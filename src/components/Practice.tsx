import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { QuestionCard } from "./QuestionCard";
import { Avatar } from "./Avatar";
import { AiExplain } from "./AiExplain";
import { StarQuestionButton } from "./StarQuestionButton";
import { ClinicalMistakesSummary } from "./ClinicalMistakesSummary";
import { Button } from "@/components/ui/button";
import { useMe } from "@/hooks/useMe";
import { fetchMistakesFor, type Option, type Question } from "@/lib/queries";
import { moodFrom } from "@/lib/game";
import { play } from "@/lib/sound";
import { saveProfileDurable } from "@/lib/profileStore";
import { recordChallengeParticipation } from "@/lib/leaderboardStore";
import {
  getKeyOverride,
  getQuestionOverride,
  subscribeOverridesChange,
} from "@/lib/questionOverrides";
import { addStudentScore } from "@/lib/studentService";
import { evaluateQuestionAnswer, recordQuestionMistake } from "@/lib/medicalData";

type Feedback = {
  correct: boolean;
  official: string[] | null;
  explanation: string | null;
  note: string | null;
};

type PracticeReviewItem = {
  questionId: string;
  pos: number;
  case_text: string | null;
  stem: string;
  options: Option[];
  selected: string[];
  official: string[];
  explanation: string | null;
  note: string | null;
  correct: boolean;
};

type Summary = {
  id: string;
  total: number;
  correct: number;
  wrong: number;
  unanswered: number;
  score20: number;
  errors: string[];
};

function resolveEffectiveQuestion(rawQ: Question): Question {
  const qOv = getQuestionOverride(rawQ.id);
  if (!qOv) return rawQ;
  return {
    ...rawQ,
    ...(qOv.stem !== undefined ? { stem: qOv.stem } : {}),
    ...(qOv.case_text !== undefined ? { case_text: qOv.case_text } : {}),
    ...(qOv.options !== undefined ? { options: qOv.options } : {}),
  };
}

export function Practice({
  questions,
  onRequestNewAttempt,
  challengeId,
  challengeTitle,
  deferFeedback = false,
}: {
  questions: Question[];
  onRequestNewAttempt?: () => boolean | Promise<boolean>;
  challengeId?: string;
  challengeTitle?: string;
  deferFeedback?: boolean;
}) {
  const { data: me } = useMe();
  const [active, setActive] = useState(questions);
  const [attempt, setAttempt] = useState<string | null>(null);
  const [i, setI] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string[]>>({});
  const [feedback, setFeedback] = useState<Record<string, Feedback>>({});
  const [streak, setStreak] = useState(0);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [reviewFilter, setReviewFilter] = useState<"errors" | "all">("errors");
  const [confirmIncomplete, setConfirmIncomplete] = useState(false);
  const [, setOverrideTick] = useState(0);
  const [mistakes, setMistakes] = useState<Map<string, { corrected_at: string | null }>>(new Map());

  useEffect(() => {
    return subscribeOverridesChange(() => setOverrideTick((t) => t + 1));
  }, []);

  useEffect(() => {
    setActive(questions);
    setI(0);
    setAnswers({});
    setFeedback({});
    setSummary(null);
    setConfirmIncomplete(false);
  }, [questions]);

  useEffect(() => {
    let cancelled = false;
    if (!active.length) return;
    setAttempt(null);
    void (async () => {
      let id: string | null = null;
      try {
        const { data, error } = await supabase.rpc("start_practice", {
          _questions: active.map((q) => q.id),
        });
        if (!error && data) id = data;
      } catch {
        // fallback
      }

      if (!id) {
        id = `practice_${Date.now()}`;
      }

      let savedAnswers = {};
      try {
        const { data: saved } = await supabase
          .from("practice_attempts")
          .select("answers")
          .eq("id", id)
          .single();
        if (saved?.answers) savedAnswers = saved.answers;
      } catch {
        // ignore
      }

      let m = new Map();
      try {
        m = await fetchMistakesFor(active.map((q) => q.id));
      } catch {
        // ignore
      }

      if (!cancelled) {
        setAttempt(id);
        setAnswers(savedAnswers as Record<string, string[]>);
        setMistakes(m);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [active]);

  const rawQ = active[i];
  const q = rawQ ? resolveEffectiveQuestion(rawQ) : undefined;
  const sel = q ? (answers[q.id] ?? []) : [];
  const fb = !deferFeedback && q ? feedback[q.id] : undefined;

  async function evaluateSingleItem(questionId: string, chosen: string[]): Promise<Feedback> {
    let r: Feedback | null = null;
    try {
      const { data, error } = await supabase.rpc("answer_practice", {
        _attempt: attempt ?? `practice_${Date.now()}`,
        _q: questionId,
        _sel: chosen,
      });
      if (!error && data) r = data as unknown as Feedback;
    } catch {
      // fallback
    }

    if (!r) {
      const ev = evaluateQuestionAnswer(questionId, chosen);
      r = {
        correct: ev.correct,
        official: ev.official,
        explanation: ev.explanation,
        note: ev.note,
      };
      recordQuestionMistake(questionId, ev.correct);
    } else {
      // Always prioritize creator manual official-key overrides if any exist
      const kOv = getKeyOverride(questionId);
      if (kOv) {
        const official = kOv.correct ?? r.official ?? [];
        const sortedSel = [...chosen]
          .map((s) => s.toUpperCase())
          .sort()
          .join(",");
        const sortedOff = [...official]
          .map((s) => s.toUpperCase())
          .sort()
          .join(",");
        r = {
          correct: sortedSel.length > 0 && sortedSel === sortedOff,
          official,
          explanation: kOv.explanation !== undefined ? kOv.explanation : r.explanation,
          note: kOv.note !== undefined ? kOv.note : r.note,
        };
      }
    }
    return r;
  }

  async function validate() {
    if (deferFeedback || !q || !attempt || !sel.length || pending.current || fb) return;
    pending.current = true;
    setBusy(true);

    try {
      const r = await evaluateSingleItem(q.id, sel);
      setFeedback((f) => ({ ...f, [q.id]: r }));
      setStreak((s) => (r.correct ? Math.max(1, s + 1) : Math.min(-1, s - 1)));
      play(r.correct ? "correct" : "wrong");
    } catch (e) {
      toast.error((e as Error).message || "Erreur de validation");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  async function finish() {
    if (!attempt || pending.current) return;

    if (deferFeedback && !confirmIncomplete) {
      const firstUnansweredIdx = active.findIndex((item) => !answers[item.id]?.length);
      if (firstUnansweredIdx >= 0) {
        const remaining = active.filter((item) => !answers[item.id]?.length).length;
        setI(firstUnansweredIdx);
        setConfirmIncomplete(true);
        toast.warning(
          `⚠️ حاول الإجابة على جميع الأسئلة أولاً (متبقي ${remaining} سؤال) قبل إظهار الحلول، أو اضغط إنهاء مرة أخرى للتأكيد.`,
          { duration: 5000 },
        );
        return;
      }
    }

    pending.current = true;
    setBusy(true);

    try {
      const nextFeedback = { ...feedback };

      if (deferFeedback) {
        for (const item of active) {
          const chosen = answers[item.id] ?? [];
          if (chosen.length > 0) {
            const ev = await evaluateSingleItem(item.id, chosen);
            nextFeedback[item.id] = ev;
            recordQuestionMistake(item.id, ev.correct);
          } else {
            const ev = evaluateQuestionAnswer(item.id, []);
            nextFeedback[item.id] = {
              correct: false,
              official: ev.official,
              explanation: ev.explanation,
              note: ev.note,
            };
            recordQuestionMistake(item.id, false);
          }
        }
        setFeedback(nextFeedback);
      }

      let sum: Summary | null = null;
      if (!deferFeedback) {
        try {
          const { data, error } = await supabase.rpc("finish_practice", { _attempt: attempt });
          if (!error && data) sum = data as unknown as Summary;
        } catch {
          // fallback
        }
      }

      if (!sum) {
        const total = active.length;
        let correct = 0;
        let wrong = 0;
        const errors: string[] = [];

        for (const item of active) {
          const itemSel = answers[item.id] ?? [];
          const itemFb = nextFeedback[item.id];
          if (itemSel.length === 0) {
            errors.push(item.id);
          } else if (itemFb?.correct) {
            correct++;
          } else {
            wrong++;
            errors.push(item.id);
          }
        }

        const unanswered = Math.max(0, total - correct - wrong);
        const score20 = total > 0 ? (correct / total) * 20 : 0;
        sum = {
          id: attempt,
          total,
          correct,
          wrong,
          unanswered,
          score20,
          errors,
        };

        // Award XP and coins durably by email
        if (me?.email && correct > 0) {
          saveProfileDurable(me.email, {
            xp: (me.xp || 120) + correct * 15,
            coins: (me.coins || 50) + correct * 2,
          });
        }
      }

      if (me && sum) {
        recordChallengeParticipation({
          userId: me.id,
          email: me.email,
          displayName: me.display_name,
          kind: "course",
          targetId: challengeId || attempt,
          ...(challengeTitle ? { targetTitle: challengeTitle } : {}),
          score20: sum.score20,
          durationSec: Math.max(1, sum.total * 30),
          correctCount: sum.correct,
          totalCount: sum.total,
        });

        if (sum.correct > 0) {
          try {
            await addStudentScore(me.id, Math.round(sum.score20), sum.correct * 10);
          } catch (err) {
            console.error("Failed to increment student score in Practice:", err);
          }
        }
      }

      setSummary(sum);
      setReviewFilter(sum.errors.length > 0 ? "errors" : "all");
      play("reveal");
      toast.success(
        deferFeedback
          ? "تم إنهاء الامتحان بنجاح! يمكنك الآن مراجعة النتيجة والحلول والأخطاء. 🎉"
          : "تم إنهاء التمرين وحفظ النتيجة بنجاح! 🎉",
      );
    } catch (e) {
      toast.error((e as Error).message || "Erreur lors de l'enregistrement");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  async function restart(list: Question[], requireHeart = false) {
    if (requireHeart && onRequestNewAttempt) {
      const ok = await onRequestNewAttempt();
      if (!ok) return;
    }
    setActive(list);
    setI(0);
    setAnswers({});
    setFeedback({});
    setSummary(null);
    setStreak(0);
    setConfirmIncomplete(false);
  }

  if (!q) {
    return (
      <div className="card-game p-8 text-center text-muted-foreground">
        Aucune question disponible dans ce cours.
      </div>
    );
  }

  if (summary) {
    // Dynamically resolve every question & official answer against latest Firestore overrides
    const reviewItems: PracticeReviewItem[] = active.map((rawItem, idx) => {
      const eff = resolveEffectiveQuestion(rawItem);
      const chosen = answers[eff.id] ?? [];
      const ev = evaluateQuestionAnswer(eff.id, chosen);
      return {
        questionId: eff.id,
        pos: eff.pos || idx + 1,
        case_text: eff.case_text,
        stem: eff.stem,
        options: Array.isArray(eff.options) ? (eff.options as Option[]) : [],
        selected: chosen,
        official: ev.official,
        explanation: ev.explanation,
        note: ev.note,
        correct: chosen.length > 0 && ev.correct,
      };
    });

    const liveCorrect = reviewItems.filter((r) => r.correct).length;
    const liveWrong = reviewItems.filter((r) => !r.correct && r.selected.length > 0).length;
    const liveUnanswered = Math.max(0, reviewItems.length - liveCorrect - liveWrong);
    const liveScore20 = reviewItems.length > 0 ? (liveCorrect / reviewItems.length) * 20 : 0;
    const wrongItems = reviewItems.filter((r) => !r.correct);
    const shownReview =
      reviewFilter === "errors" && wrongItems.length > 0 ? wrongItems : reviewItems;

    return (
      <div className="space-y-6">
        <section className="space-y-5 py-6 card-game p-6 animate-pop">
          <h2 className="font-display text-2xl font-bold">Résultats · نتائج المحاولة</h2>
          <p className="text-success font-semibold">✓ Tentative enregistrée avec succès</p>
          <div className="flex items-baseline gap-2">
            <strong className="font-display text-5xl font-bold text-primary">
              {liveScore20.toFixed(2)}
            </strong>
            <span className="text-2xl text-muted-foreground">/ 20</span>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="bg-success/10 border border-success/30 rounded-xl p-3 text-center">
              <span className="block text-xs text-muted-foreground">Correctes</span>
              <span className="font-display text-xl font-bold text-success">✅ {liveCorrect}</span>
            </div>
            <div className="bg-destructive/10 border border-destructive/30 rounded-xl p-3 text-center">
              <span className="block text-xs text-muted-foreground">Fausses</span>
              <span className="font-display text-xl font-bold text-destructive">
                ❌ {liveWrong}
              </span>
            </div>
            <div className="bg-muted border border-border rounded-xl p-3 text-center">
              <span className="block text-xs text-muted-foreground">Sans réponse</span>
              <span className="font-display text-xl font-bold">⏭ {liveUnanswered}</span>
            </div>
            <div className="bg-primary/10 border border-primary/30 rounded-xl p-3 text-center">
              <span className="block text-xs text-muted-foreground">Taux de réussite</span>
              <span className="font-display text-xl font-bold text-primary">
                {reviewItems.length > 0 ? Math.round((liveCorrect / reviewItems.length) * 100) : 0}%
              </span>
            </div>
          </div>
          <div className="flex flex-wrap gap-3 pt-3">
            {wrongItems.length > 0 && (
              <Button
                onClick={() =>
                  void restart(
                    active.filter((item) => wrongItems.some((w) => w.questionId === item.id)),
                  )
                }
                className="bg-destructive text-destructive-foreground font-semibold"
              >
                🔁 Rejouer mes erreurs ({wrongItems.length})
              </Button>
            )}
            <Button variant="outline" onClick={() => void restart([...questions], true)}>
              🔄 Nouvelle tentative complète
            </Button>
          </div>
        </section>

        {reviewItems.length > 0 && (
          <ClinicalMistakesSummary
            mistakes={wrongItems.map((r) => ({
              questionId: r.questionId,
              pos: r.pos,
              stem: r.stem,
              caseText: r.case_text,
              selected: r.selected,
              official: r.official,
              explanation: r.explanation,
              note: r.note,
            }))}
            score={liveScore20}
            total={reviewItems.length}
          />
        )}

        {/* Full Solutions & Errors Review */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-display text-lg font-bold">
              📋 الحلول الرسمية والأخطاء (Solutions & Erreurs)
            </h3>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  play("click");
                  setReviewFilter("errors");
                }}
                className={`rounded-full px-3.5 py-1.5 text-xs font-bold transition ${
                  reviewFilter === "errors" && wrongItems.length > 0
                    ? "bg-destructive text-destructive-foreground"
                    : "border bg-card text-muted-foreground"
                }`}
              >
                ❌ الأخطاء فقط ({wrongItems.length})
              </button>
              <button
                type="button"
                onClick={() => {
                  play("click");
                  setReviewFilter("all");
                }}
                className={`rounded-full px-3.5 py-1.5 text-xs font-bold transition ${
                  reviewFilter === "all" || wrongItems.length === 0
                    ? "bg-primary text-primary-foreground"
                    : "border bg-card text-muted-foreground"
                }`}
              >
                📋 كل الأسئلة والحلول ({reviewItems.length})
              </button>
            </div>
          </div>

          <div className="space-y-4">
            {shownReview.map((r) => (
              <div key={r.questionId} className="card-game p-5">
                {r.case_text && (
                  <div className="mb-3 whitespace-pre-line rounded-xl bg-secondary p-3 text-sm">
                    <b>Cas clinique · </b>
                    {r.case_text}
                  </div>
                )}
                <div className="mb-2 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="rounded-lg bg-primary-soft px-2 py-0.5 text-xs font-bold text-primary">
                      Q{r.pos}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                        r.correct
                          ? "bg-success/15 text-success"
                          : r.selected.length
                            ? "bg-destructive/15 text-destructive"
                            : "bg-muted text-muted-foreground"
                      }`}
                    >
                      {r.correct ? "✅ إجابة صحيحة" : r.selected.length ? "❌ خطأ" : "⏭ بدون إجابة"}
                    </span>
                  </div>
                  <StarQuestionButton
                    questionId={r.questionId}
                    question={{
                      id: r.questionId,
                      stem: r.stem,
                      case_text: r.case_text,
                      options: r.options,
                      pos: r.pos,
                    }}
                    size="sm"
                  />
                </div>
                <p className="whitespace-pre-line font-medium">{r.stem}</p>
                <div className="mt-3 space-y-1.5">
                  {r.options.map((o) => {
                    const isOfficial = r.official.includes(o.key);
                    const isChosen = r.selected.includes(o.key);
                    return (
                      <div
                        key={o.key}
                        className={`rounded-lg border p-2 text-sm ${
                          isOfficial
                            ? "border-success bg-success/10"
                            : isChosen
                              ? "border-destructive bg-destructive/10"
                              : ""
                        }`}
                      >
                        <b>{o.key}.</b> {o.text} {isOfficial && "✅"}{" "}
                        {isChosen && !isOfficial && "❌"}
                      </div>
                    );
                  })}
                </div>
                <div className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
                  <div className="rounded-lg bg-muted p-2">
                    Ta réponse : <b>{r.selected.join(", ") || "—"}</b>
                  </div>
                  <div className="rounded-lg bg-success/10 p-2">
                    Réponse officielle : <b>{r.official.join(", ") || "—"}</b>
                  </div>
                </div>
                {r.explanation && (
                  <p className="mt-2 whitespace-pre-line rounded-lg bg-secondary p-2 text-sm">
                    <b>Explication officielle :</b> {r.explanation}
                  </p>
                )}
                {r.note && (
                  <p className="ar mt-2 rounded-lg bg-warning/20 p-2 text-sm">
                    📝 ملاحظة: {r.note}
                  </p>
                )}
                <AiExplain
                  key={r.questionId}
                  questionId={r.questionId}
                  selected={r.selected}
                  question={{
                    id: r.questionId,
                    stem: r.stem,
                    case_text: r.case_text,
                    options: r.options,
                    pos: r.pos,
                  }}
                  official={{
                    correct: r.official,
                    explanation: r.explanation || "",
                    note: r.note || null,
                  }}
                />
              </div>
            ))}
          </div>
        </section>
      </div>
    );
  }

  const answeredCount = active.filter((item) => (answers[item.id]?.length ?? 0) > 0).length;
  const remainingCount = Math.max(0, active.length - answeredCount);

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_200px]">
      <div className="min-w-0">
        {deferFeedback && (
          <div
            dir="rtl"
            className="mb-3 rounded-2xl border border-primary/25 bg-primary/5 px-4 py-2.5 text-xs font-semibold text-primary"
          >
            🔒 وضع امتحان المادة: حاول الإجابة على كل الأسئلة أولاً، ولن يظهر الحل أو الأخطاء إلا في
            النتيجة النهائية بعد الضغط على إنهاء.
          </div>
        )}

        <div className="mb-3 flex justify-between text-sm font-medium text-muted-foreground">
          <span>
            Question {i + 1} / {active.length}
          </span>
          <span>
            {deferFeedback
              ? `${answeredCount} / ${active.length} مجاب عنها`
              : `${Object.keys(feedback).length} validées`}
          </span>
        </div>

        <QuestionCard
          q={q}
          index={q.pos || i + 1}
          selected={sel}
          disabled={busy || !!fb}
          reveal={fb?.official ?? null}
          mistake={deferFeedback ? undefined : mistakes.get(q.id)}
          onToggle={(k) => {
            play(sel.length ? "change" : "select");
            setConfirmIncomplete(false);
            setAnswers((a) => ({
              ...a,
              [q.id]: sel.includes(k) ? sel.filter((x) => x !== k) : [...sel, k].sort(),
            }));
          }}
        />

        {fb && (
          <div className="mt-4 space-y-3 border-t border-border pt-4 card-game p-4">
            <div className="flex items-center gap-2">
              <span
                className={`text-base font-bold ${fb.correct ? "text-success" : "text-destructive"}`}
              >
                {fb.correct
                  ? "✓ Bonne réponse !"
                  : `❌ Réponse officielle : ${fb.official?.join(", ") || "A"}`}
              </span>
            </div>
            {fb.explanation && (
              <p className="whitespace-pre-line text-sm text-muted-foreground bg-muted/50 p-3 rounded-xl border border-border">
                💡 {fb.explanation}
              </p>
            )}
            {fb.note && (
              <p className="whitespace-pre-line text-xs text-muted-foreground">📌 {fb.note}</p>
            )}
            <AiExplain
              key={q.id}
              questionId={q.id}
              selected={sel}
              question={q}
              official={{
                correct: fb.official || [],
                explanation: fb.explanation || "",
                note: fb.note || null,
              }}
            />
          </div>
        )}

        {deferFeedback && confirmIncomplete && remainingCount > 0 && (
          <div
            dir="rtl"
            className="mt-4 rounded-2xl border-2 border-amber-400/70 bg-amber-50 p-3 text-center text-xs font-bold text-amber-900"
          >
            ⚠️ لم تجب بعد على {remainingCount} سؤالاً. يمكنك إكمالها الآن أو الضغط على زر الإنهاء
            مجدداً للتسليم وعرض الحلول.
          </div>
        )}

        <div className="mt-5 flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            disabled={i === 0 || busy}
            aria-label="Question précédente"
            onClick={() => {
              play("click");
              setI(i - 1);
            }}
          >
            ← Précédente
          </Button>

          {!deferFeedback && !fb && (
            <Button
              disabled={!sel.length || busy || !attempt}
              onClick={() => void validate()}
              className="bg-primary text-primary-foreground font-bold shadow-pop"
            >
              Valider (تأكيد)
            </Button>
          )}

          {i < active.length - 1 && (
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => {
                play("click");
                setI(i + 1);
              }}
            >
              {deferFeedback || fb ? "Suivante →" : "Passer →"}
            </Button>
          )}

          <Button
            variant={deferFeedback ? "default" : "secondary"}
            disabled={busy || !attempt}
            onClick={() => void finish()}
            className={`ml-auto font-semibold ${deferFeedback ? "bg-hero text-primary-foreground shadow-pop" : ""}`}
          >
            {deferFeedback
              ? confirmIncomplete && remainingCount > 0
                ? `تأكيد الإنهاء (${answeredCount}/${active.length})`
                : "Terminer et voir solutions · إنهاء وعرض الحلول"
              : "Terminer (إنهاء)"}
          </Button>
        </div>
      </div>

      <div className="order-first flex flex-col gap-3 lg:order-last lg:self-start">
        {me && (
          <div className="flex justify-center card-game p-4">
            <Avatar
              config={me.avatar}
              pet={me.pet}
              mood={deferFeedback ? "neutral" : moodFrom(streak)}
              size={110}
            />
          </div>
        )}
        {deferFeedback && active.length > 1 && (
          <div className="card-game p-3">
            <div className="mb-2 text-[11px] font-bold text-muted-foreground">
              الأسئلة ({answeredCount}/{active.length})
            </div>
            <div className="flex flex-wrap gap-1.5">
              {active.map((item, idx) => {
                const isDone = (answers[item.id]?.length ?? 0) > 0;
                const isCurrent = idx === i;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      play("click");
                      setI(idx);
                    }}
                    className={`h-7 min-w-[28px] rounded-lg px-1.5 text-xs font-bold transition ${
                      isCurrent
                        ? "bg-primary text-primary-foreground ring-2 ring-primary/40"
                        : isDone
                          ? "bg-primary-soft text-primary border border-primary/30"
                          : "bg-muted text-muted-foreground hover:bg-muted/80"
                    }`}
                  >
                    {idx + 1}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
