import { pageMetadata } from "@/lib/metadata";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Avatar } from "@/components/Avatar";
import { QuestionCard } from "@/components/QuestionCard";
import { useMe, useRefreshMe } from "@/hooks/useMe";
import { fetchMistakesFor, type Question } from "@/lib/queries";
import { fmtTime, EXAM_DURATION_SECONDS, examSecondsLeft } from "@/lib/game";
import {
  evaluateQuestionAnswer,
  getBundledExam,
  normalizeExamTitle,
  recordQuestionMistake,
} from "@/lib/medicalData";
import { getQuestionOverride, subscribeOverridesChange } from "@/lib/questionOverrides";
import { recordChallengeParticipation } from "@/lib/leaderboardStore";
import { saveProfileDurable } from "@/lib/profileStore";
import { play } from "@/lib/sound";
import { addStudentScore } from "@/lib/studentService";

export const Route = createFileRoute("/_authenticated/play/$attemptId")({
  head: () =>
    pageMetadata(
      "Examen en cours",
      "Examen médical chronométré de la Faculté de Médecine de Blida.",
    ),
  component: Play,
});

const LIMIT = EXAM_DURATION_SECONDS;

function extractExamIdFromAttemptId(attemptId: string): string | null {
  if (!attemptId.startsWith("local_exam_")) return null;
  const withoutPrefix = attemptId.slice("local_exam_".length);
  const lastUnderscore = withoutPrefix.lastIndexOf("_");
  return lastUnderscore > 0 ? withoutPrefix.slice(0, lastUnderscore) : withoutPrefix;
}

function Play() {
  const { attemptId } = Route.useParams();
  const nav = useNavigate();
  const { data: me } = useMe();
  const refreshMe = useRefreshMe();
  const storeKey = `zqcm-ans-${attemptId}`;
  const [answers, setAnswers] = useState<Record<string, string[]>>({});
  const [left, setLeft] = useState(LIMIT);
  const [submitting, setSubmitting] = useState(false);
  const [confirmIncomplete, setConfirmIncomplete] = useState(false);
  const [, setOverrideTick] = useState(0);
  const submitted = useRef(false);

  useEffect(() => {
    return subscribeOverridesChange(() => setOverrideTick((t) => t + 1));
  }, []);

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ["play", attemptId],
    queryFn: async () => {
      if (!attemptId.startsWith("local_exam_")) {
        try {
          const { data: a } = await supabase
            .from("attempts")
            .select("*")
            .eq("id", attemptId)
            .maybeSingle();

          if (a && a.exam_id) {
            const [{ data: qs }, { data: exam }] = await Promise.all([
              supabase.from("questions").select("*").eq("exam_id", a.exam_id).order("pos"),
              supabase.from("exams").select("title,year,unit").eq("id", a.exam_id).maybeSingle(),
            ]);

            let mistakes = new Map();
            try {
              if (qs && qs.length > 0) {
                const res = await fetchMistakesFor(qs.map((q) => q.id));
                if (res) mistakes = res;
              }
            } catch (e) {
              console.warn("Could not fetch mistakes:", e);
            }

            setAnswers((a.answers as Record<string, string[]>) || {});
            return {
              a,
              qs: (qs ?? []) as unknown as Question[],
              exam: exam
                ? { title: normalizeExamTitle(exam) }
                : { title: "Unité 01 ; cardio 🫀 3 ème année med" },
              mistakes,
            };
          }
        } catch {
          // fallback below
        }
      }

      const localStr = localStorage.getItem(`attempt_${attemptId}`);
      let localA = localStr ? JSON.parse(localStr) : null;
      const examId = localA?.exam_id || extractExamIdFromAttemptId(attemptId) || "exam-uei1-2025";
      if (!localA) {
        localA = {
          id: attemptId,
          exam_id: examId,
          started_at: new Date().toISOString(),
          answers: {},
          duration_sec: 3600,
        };
        localStorage.setItem(`attempt_${attemptId}`, JSON.stringify(localA));
      }

      const bundled = getBundledExam(examId);
      setAnswers((localA.answers as Record<string, string[]>) || {});
      return {
        a: localA,
        qs: bundled.questions,
        exam: bundled.exam
          ? { title: bundled.exam.title }
          : { title: "Unité 01 ; cardio 🫀 3 ème année med" },
        mistakes: new Map(),
      };
    },
    staleTime: Infinity,
  });

  useEffect(() => {
    const s = localStorage.getItem(storeKey);
    if (s) {
      try {
        setAnswers(JSON.parse(s));
      } catch {
        setAnswers({});
      }
    }
  }, [storeKey]);

  useEffect(() => {
    if (data?.a?.submitted_at) {
      nav({ to: "/results/$attemptId", params: { attemptId } });
    }
  }, [data, nav, attemptId]);

  const submit = useCallback(
    async (auto = false) => {
      if (submitted.current) return;

      const qs = data?.qs || [];
      if (!auto && qs.length > 0 && !confirmIncomplete) {
        const firstUnanswered = qs.find((item) => !answers[item.id]?.length);
        if (firstUnanswered) {
          const remaining = qs.filter((item) => !answers[item.id]?.length).length;
          setConfirmIncomplete(true);
          toast.warning(
            `⚠️ حاول الإجابة على جميع الأسئلة أولاً (متبقي ${remaining} سؤال) قبل إظهار النتيجة والحلول، أو اضغط تسليم مرة أخرى للتأكيد.`,
            { duration: 5000 },
          );
          document
            .getElementById(`q-${firstUnanswered.id}`)
            ?.scrollIntoView({ behavior: "smooth", block: "center" });
          return;
        }
      }

      submitted.current = true;
      setSubmitting(true);
      play("submit");
      const cur = JSON.parse(localStorage.getItem(storeKey) || "{}");

      if (!attemptId.startsWith("local_exam_")) {
        try {
          await supabase.rpc("submit_attempt", {
            _attempt: attemptId,
            _answers: cur,
          });
        } catch {
          // fallback
        }
      }

      let correctCount = 0;
      let wrongCount = 0;
      for (const item of qs) {
        const userSel = cur[item.id] || [];
        if (userSel.length) {
          const ev = evaluateQuestionAnswer(item.id, userSel);
          recordQuestionMistake(item.id, ev.correct);
          if (ev.correct) correctCount++;
          else wrongCount++;
        } else {
          recordQuestionMistake(item.id, false);
        }
      }
      const unansweredCount = Math.max(0, qs.length - correctCount - wrongCount);
      const score20 = qs.length > 0 ? (correctCount / qs.length) * 20 : 0;

      // Save updated answers in local attempt for error & full review
      try {
        const prevLocal = JSON.parse(localStorage.getItem(`attempt_${attemptId}`) || "{}");
        localStorage.setItem(
          `attempt_${attemptId}`,
          JSON.stringify({
            ...prevLocal,
            id: attemptId,
            exam_id: data?.a?.exam_id || prevLocal.exam_id || "exam-uei1-2025",
            answers: cur,
            submitted_at: new Date().toISOString(),
          }),
        );
      } catch {
        // ignore
      }

      const localResult = {
        id: attemptId,
        exam_id: data?.a?.exam_id || "exam-uei1-2025",
        score20,
        correct_count: correctCount,
        wrong_count: wrongCount,
        unanswered_count: unansweredCount,
        duration_sec: Math.max(1, 3600 - (left || 0)),
        attempt_number: 1,
        submitted_at: new Date().toISOString(),
      };
      localStorage.setItem(`result_${attemptId}`, JSON.stringify(localResult));

      if (me) {
        const examIdResolved = data?.a?.exam_id || "exam-uei1-2025";
        recordChallengeParticipation({
          userId: me.id,
          email: me.email,
          displayName: me.display_name,
          kind: "exam",
          targetId: examIdResolved,
          ...(data?.exam?.title ? { targetTitle: data.exam.title } : {}),
          score20,
          durationSec: Math.max(1, 3600 - (left || 0)),
          correctCount,
          totalCount: qs.length,
        });

        try {
          await addStudentScore(me.id, Math.round(score20), correctCount * 10);
        } catch (err) {
          console.error("Failed to update student score in Firestore:", err);
        }
      }

      if (me?.email && correctCount > 0) {
        saveProfileDurable(me.email, {
          xp: (me.xp || 0) + correctCount * 15,
          coins: (me.coins || 0) + correctCount * 2,
        });
        refreshMe();
      }

      localStorage.removeItem(storeKey);
      if (auto) toast("⏰ Temps écoulé — copie soumise automatiquement");
      nav({ to: "/results/$attemptId", params: { attemptId } });
    },
    [answers, attemptId, confirmIncomplete, data, left, me, nav, refreshMe, storeKey],
  );

  useEffect(() => {
    if (!data?.a?.started_at) return;
    const tick = () => {
      const l = examSecondsLeft(data.a.started_at);
      setLeft(l);
      if (l === 0) void submit(true);
    };
    tick();
    const t = setInterval(() => {
      const l = examSecondsLeft(data.a.started_at);
      setLeft(l);
      if (l === 300) play("warning");
      if (l === 60) play("finalMinute");
      if (l === 0) {
        clearInterval(t);
        void submit(true);
      }
    }, 1000);
    return () => clearInterval(t);
  }, [data, submit]);

  async function toggle(q: Question, k: string) {
    const cur = answers[q.id] ?? [];
    const next = cur.includes(k) ? cur.filter((x) => x !== k) : [...cur, k].sort();
    // Play neutral selection feedback only; keep official solution hidden until full exam submission
    play(cur.length ? "change" : "select");
    const all = { ...answers, [q.id]: next };
    setAnswers(all);
    setConfirmIncomplete(false);
    localStorage.setItem(storeKey, JSON.stringify(all));

    const isLocalAttempt = attemptId.startsWith("local_exam_");
    if (isLocalAttempt) {
      try {
        const prevLocal = JSON.parse(localStorage.getItem(`attempt_${attemptId}`) || "{}");
        localStorage.setItem(
          `attempt_${attemptId}`,
          JSON.stringify({ ...prevLocal, answers: all }),
        );
      } catch {
        // ignore
      }
    } else {
      try {
        const { error: saveError } = await supabase.rpc("save_exam_answers", {
          _attempt: attemptId,
          _answers: all,
        });
        if (saveError) {
          toast.error("Réponse non enregistrée : vérifie la connexion.");
        }
      } catch {
        // fallback locally
      }
    }
  }

  if (isLoading) {
    return <div className="p-8 text-center font-semibold">Chargement de l'examen… ⏳</div>;
  }

  if (isError || !data) {
    return (
      <div className="p-8 text-center text-destructive">
        Une erreur est survenue : {(error as Error)?.message || "Impossible de charger l'examen"}
      </div>
    );
  }

  const effectiveQuestions = data.qs.map((rawQ) => {
    const qOv = getQuestionOverride(rawQ.id);
    if (!qOv) return rawQ;
    return {
      ...rawQ,
      ...(qOv.stem !== undefined ? { stem: qOv.stem } : {}),
      ...(qOv.case_text !== undefined ? { case_text: qOv.case_text } : {}),
      ...(qOv.options !== undefined ? { options: qOv.options } : {}),
    };
  });

  const answered = effectiveQuestions.filter((q) => (answers[q.id]?.length ?? 0) > 0).length;
  const remainingCount = Math.max(0, effectiveQuestions.length - answered);

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-30 border-b bg-background/90 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-2">
          <div>
            <h1 className="font-display font-bold">{data.exam?.title}</h1>
            <p className="text-xs text-muted-foreground">
              {answered}/{effectiveQuestions.length} réponses
              {remainingCount > 0 ? ` · متبقي ${remainingCount}` : " · مكتمل ✓"}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Avatar config={me?.avatar} mood="neutral" size={48} />
            <div>
              <strong className={left < 300 ? "text-destructive" : "text-primary"}>
                {fmtTime(left)}
              </strong>
              <p className="text-xs">Concentré·e 🧐</p>
            </div>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-3xl space-y-4 px-4 py-6">
        <div
          dir="rtl"
          className="rounded-2xl border border-primary/25 bg-primary/5 px-4 py-2.5 text-xs font-semibold text-primary"
        >
          🔒 وضع الامتحان الكامل: لن تظهر الحلول أو التقييم حتى تجيب على الأسئلة وتُنهي الامتحان،
          وستجد جميع الحلول والأخطاء في النتيجة النهائية.
        </div>

        {effectiveQuestions.map((q) => (
          <QuestionCard
            key={q.id}
            q={q}
            index={q.pos}
            selected={answers[q.id] ?? []}
            onToggle={(k) => void toggle(q, k)}
          />
        ))}

        {confirmIncomplete && remainingCount > 0 && (
          <div
            dir="rtl"
            className="rounded-2xl border-2 border-amber-400/70 bg-amber-50 p-3 text-center text-xs font-bold text-amber-900"
          >
            ⚠️ لم تجب بعد على {remainingCount} سؤالاً. يمكنك إكمالها أو الضغط على الزر أدناه مجدداً
            للتسليم وعرض النتيجة والحلول.
          </div>
        )}

        <Button disabled={submitting} onClick={() => void submit(false)} className="w-full">
          {submitting
            ? "Enregistrement…"
            : confirmIncomplete && remainingCount > 0
              ? `تأكيد التسليم الآن وعرض النتيجة والحلول (${answered}/${effectiveQuestions.length})`
              : "Terminer et voir les résultats · إنهاء وعرض النتائج والحلول"}
        </Button>
      </main>
    </div>
  );
}
