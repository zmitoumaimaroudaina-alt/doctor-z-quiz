import { pageMetadata } from "@/lib/metadata";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { AppShell } from "@/components/AppShell";
import { Avatar } from "@/components/Avatar";
import { AiExplain } from "@/components/AiExplain";
import { StarQuestionButton } from "@/components/StarQuestionButton";
import { ClinicalMistakesSummary } from "@/components/ClinicalMistakesSummary";
import { useMe } from "@/hooks/useMe";
import { fmtTime } from "@/lib/game";
import { evaluateQuestionAnswer, getBundledExam, getBundledKey } from "@/lib/medicalData";
import {
  getKeyOverride,
  getQuestionOverride,
  subscribeOverridesChange,
} from "@/lib/questionOverrides";
import { play } from "@/lib/sound";

export const Route = createFileRoute("/_authenticated/results/$attemptId")({
  head: () => pageMetadata("Résultats", "Score, statistiques et erreurs de ton examen médical."),
  component: Results,
});

type ReviewRow = {
  question_id: string;
  pos: number;
  case_text: string | null;
  stem: string;
  options: { key: string; text: string }[];
  selected: string[];
  official: string[];
  explanation: string | null;
  note: string | null;
  ok: boolean;
};

function Results() {
  const { attemptId } = Route.useParams();
  const { data: me } = useMe();
  const [reviewFilter, setReviewFilter] = useState<"errors" | "all">("errors");
  const [overrideTick, setOverrideTick] = useState(0);

  useEffect(() => {
    return subscribeOverridesChange(() => setOverrideTick((t) => t + 1));
  }, []);

  const { data, error } = useQuery({
    queryKey: ["results", attemptId, overrideTick],
    queryFn: async () => {
      type AttemptResultSummary = {
        exam_id?: string | null | undefined;
        score20?: number | string | null | undefined;
        correct_count?: number | string | null | undefined;
        wrong_count?: number | string | null | undefined;
        unanswered_count?: number | string | null | undefined;
        duration_sec?: number | string | null | undefined;
        attempt_number?: number | string | null | undefined;
        [key: string]: unknown;
      };
      let attemptRow: AttemptResultSummary | null = null;
      let lb: Array<{
        user_id: string;
        display_name?: string;
        rnk: number;
        score20?: number;
        duration_sec?: number;
      }> = [];
      let prevBest = 0;
      let hadPrev = false;
      let examMeta: { title: string } | null = null;
      let reviewRows: ReviewRow[] = [];

      try {
        const { data: a } = await supabase
          .from("attempts")
          .select("*")
          .eq("id", attemptId)
          .single();
        if (a && a.exam_id && a.submitted_at) {
          attemptRow = a as unknown as AttemptResultSummary;
          const [{ data: lbData }, { data: prev }, { data: exam }, { data: remoteReview }] =
            await Promise.all([
              supabase.rpc("leaderboard", { _exam: a.exam_id }),
              supabase
                .from("attempts")
                .select("score20")
                .eq("exam_id", a.exam_id)
                .eq("user_id", a.user_id)
                .not("submitted_at", "is", null)
                .neq("id", attemptId),
              supabase.from("exams").select("title").eq("id", a.exam_id).single(),
              supabase.rpc("attempt_review", { _attempt: attemptId }),
            ]);

          lb = (lbData ?? []) as typeof lb;
          prevBest = Math.max(0, ...(prev ?? []).map((p) => Number(p.score20)));
          hadPrev = !!prev?.length;
          examMeta = exam;

          if (remoteReview && remoteReview.length > 0) {
            reviewRows = remoteReview.map((row) => {
              const qOv = getQuestionOverride(row.question_id);
              const kOv = getKeyOverride(row.question_id);
              const official = kOv?.correct ?? row.official ?? [];
              const sel = (row.selected as string[] | null) ?? [];
              const sortedSel = [...sel]
                .map((s) => s.toUpperCase())
                .sort()
                .join(",");
              const sortedOff = [...official]
                .map((s) => s.toUpperCase())
                .sort()
                .join(",");
              return {
                question_id: row.question_id,
                pos: row.pos,
                case_text: qOv?.case_text !== undefined ? qOv.case_text : row.case_text,
                stem: qOv?.stem ?? row.stem,
                options: (qOv?.options ?? row.options) as { key: string; text: string }[],
                selected: sel,
                official,
                explanation: kOv?.explanation !== undefined ? kOv.explanation : row.explanation,
                note: kOv?.note !== undefined ? kOv.note : row.note,
                ok: sortedSel.length > 0 && sortedSel === sortedOff,
              };
            });
          }
        }
      } catch {
        // fallback below
      }

      if (!attemptRow) {
        const resStr = localStorage.getItem(`result_${attemptId}`);
        const attemptStr = localStorage.getItem(`attempt_${attemptId}`);
        if (!resStr) throw new Error("Résultats introuvables.");
        const localRes = JSON.parse(resStr) as AttemptResultSummary;
        const localAttempt = attemptStr
          ? (JSON.parse(attemptStr) as { exam_id?: string; answers?: Record<string, string[]> })
          : null;
        const examId = String(localAttempt?.exam_id || localRes.exam_id || "exam-uei1-2025");
        const bundled = getBundledExam(examId);
        const ansMap = localAttempt?.answers || {};

        reviewRows = bundled.questions.map((q) => {
          const selected = ansMap[q.id] ?? [];
          const ev = selected.length ? evaluateQuestionAnswer(q.id, selected) : null;
          const key = getBundledKey(q.id);
          return {
            question_id: q.id,
            pos: q.pos,
            case_text: q.case_text,
            stem: q.stem,
            options: q.options as { key: string; text: string }[],
            selected,
            official: key.correct,
            explanation: key.explanation,
            note: key.note,
            ok: ev ? ev.correct : false,
          };
        });

        // Recompute score dynamically against latest creator overrides
        const total = reviewRows.length;
        const correctCount = reviewRows.filter((r) => r.ok).length;
        const wrongCount = reviewRows.filter((r) => !r.ok && r.selected.length > 0).length;
        const unansweredCount = Math.max(0, total - correctCount - wrongCount);
        const liveScore20 = total > 0 ? (correctCount / total) * 20 : Number(localRes.score20 ?? 0);

        attemptRow = {
          ...localRes,
          score20: total > 0 ? liveScore20 : (localRes.score20 ?? 0),
          correct_count: total > 0 ? correctCount : (localRes.correct_count ?? 0),
          wrong_count: total > 0 ? wrongCount : (localRes.wrong_count ?? 0),
          unanswered_count: total > 0 ? unansweredCount : (localRes.unanswered_count ?? 0),
        };

        lb = [
          {
            user_id: me?.id || "me",
            display_name: me?.display_name || "Moi",
            rnk: 1,
            score20: Number(attemptRow.score20 ?? 0),
            duration_sec: Number(attemptRow.duration_sec ?? 0),
          },
        ];
        prevBest = Number(attemptRow.score20 ?? 0);
        hadPrev = false;
        examMeta = bundled.exam ? { title: bundled.exam.title } : { title: "Examen Médical" };
      } else if (reviewRows.length > 0) {
        const total = reviewRows.length;
        const correctCount = reviewRows.filter((r) => r.ok).length;
        const wrongCount = reviewRows.filter((r) => !r.ok && r.selected.length > 0).length;
        const unansweredCount = Math.max(0, total - correctCount - wrongCount);
        attemptRow = {
          ...attemptRow,
          score20: total > 0 ? (correctCount / total) * 20 : (attemptRow.score20 ?? 0),
          correct_count: correctCount,
          wrong_count: wrongCount,
          unanswered_count: unansweredCount,
        };
      }

      const finalAttemptRow: AttemptResultSummary = attemptRow;

      return {
        a: finalAttemptRow,
        lb,
        prevBest,
        hadPrev,
        exam: examMeta,
        reviewRows,
      };
    },
  });

  useEffect(() => {
    if (data) play(data.hadPrev && Number(data.a.score20) > data.prevBest ? "best" : "reveal");
  }, [data]);

  if (error)
    return (
      <AppShell>
        <p className="text-destructive">{(error as Error).message}</p>
      </AppShell>
    );
  if (!data || !me)
    return (
      <AppShell>
        <p>…</p>
      </AppShell>
    );

  const { a, lb, reviewRows } = data;
  const score = Number(a.score20 ?? 0);
  const pass = score >= 10;
  const mine = lb.find((r) => r.user_id === me.id);
  const best = Math.max(score, data.prevBest);
  const wrongItems = reviewRows.filter((r) => !r.ok);
  const shownReview = reviewFilter === "errors" && wrongItems.length > 0 ? wrongItems : reviewRows;

  return (
    <AppShell>
      <div className="card-game overflow-hidden animate-pop">
        <div
          className={`flex flex-col items-center gap-2 p-6 text-center ${pass ? "bg-success/10" : "bg-destructive/10"}`}
        >
          <Avatar
            config={me.avatar}
            mood={pass ? (score >= 15 ? "veryHappy" : "happy") : score < 6 ? "angry" : "sad"}
            pet={me.pet}
            size={120}
          />
          <div className="text-sm text-muted-foreground">{data.exam?.title}</div>
          <div className="font-display text-6xl font-bold">
            {score.toFixed(2)}
            <span className="text-2xl text-muted-foreground">/20</span>
          </div>
          <div
            className={`rounded-full px-4 py-1 font-semibold ${pass ? "bg-success text-success-foreground" : "bg-destructive text-destructive-foreground"}`}
          >
            {pass ? "Admis ✅" : "Ajourné ❌"}
          </div>
          {data.hadPrev && score > data.prevBest && (
            <div className="font-semibold text-primary">🎉 Nouveau record personnel !</div>
          )}
        </div>
        <div className="grid grid-cols-2 gap-3 p-5 sm:grid-cols-5">
          <S l="Pourcentage" v={`${Math.round((score / 20) * 100)}%`} />
          <S l="Correctes" v={`✅ ${Number(a.correct_count ?? 0)}`} />
          <S l="Fausses" v={`❌ ${Number(a.wrong_count ?? 0)}`} />
          <S l="Sans réponse" v={`⏭ ${Number(a.unanswered_count ?? 0)}`} />
          <S l="Temps" v={fmtTime(Number(a.duration_sec ?? 0))} />
          <S l="Tentative" v={`#${Number(a.attempt_number ?? 1)}`} />
          <S l="Meilleur score" v={best.toFixed(2)} />
          <S l="Rang" v={mine ? `#${mine.rnk} / ${lb.length}` : "—"} />
        </div>
        <div className="flex flex-col gap-3 p-5 pt-0 sm:flex-row">
          <Link
            to="/exam/$examId"
            params={{ examId: String(a.exam_id ?? "") }}
            className="flex-1 rounded-xl border py-3 text-center font-semibold"
          >
            🔄 Refaire l'examen
          </Link>
          <Link
            to="/erreurs/$attemptId"
            params={{ attemptId }}
            className="flex-1 rounded-xl bg-hero py-3 text-center font-semibold text-primary-foreground"
          >
            ❌ Voir mes erreurs ({wrongItems.length})
          </Link>
        </div>
      </div>

      {reviewRows.length > 0 && (
        <div className="mt-6">
          <ClinicalMistakesSummary
            mistakes={wrongItems.map((r) => ({
              questionId: r.question_id,
              pos: r.pos,
              stem: r.stem,
              caseText: r.case_text,
              selected: r.selected,
              official: r.official,
              explanation: r.explanation,
              note: r.note,
            }))}
            score={score}
            total={reviewRows.length}
          />
        </div>
      )}

      {reviewRows.length > 0 && (
        <section className="mt-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-lg font-bold">
              📋 الحلول الرسمية والأخطاء (Correction & Erreurs)
            </h2>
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
                ❌ الأخطاء ({wrongItems.length})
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
                📋 كل الأسئلة والحلول ({reviewRows.length})
              </button>
            </div>
          </div>

          <div className="space-y-4">
            {shownReview.map((r) => (
              <div key={r.question_id} className="card-game p-5">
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
                        r.ok
                          ? "bg-success/15 text-success"
                          : r.selected.length
                            ? "bg-destructive/15 text-destructive"
                            : "bg-muted text-muted-foreground"
                      }`}
                    >
                      {r.ok ? "✅ إجابة صحيحة" : r.selected.length ? "❌ خطأ" : "⏭ بدون إجابة"}
                    </span>
                  </div>
                  <StarQuestionButton
                    questionId={r.question_id}
                    question={{
                      id: r.question_id,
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
                  questionId={r.question_id}
                  selected={r.selected}
                  question={{
                    id: r.question_id,
                    stem: r.stem || "Question d'examen",
                    case_text: r.case_text || null,
                    options: r.options || [],
                    pos: r.pos || 1,
                  }}
                  official={{
                    correct: r.official || [],
                    explanation: r.explanation || "",
                    note: r.note || null,
                  }}
                />
              </div>
            ))}
          </div>
        </section>
      )}
    </AppShell>
  );
}
const S = ({ l, v }: { l: string; v: string }) => (
  <div className="rounded-xl bg-muted p-3 text-center">
    <div className="text-[11px] text-muted-foreground">{l}</div>
    <div className="font-display text-lg font-bold">{v}</div>
  </div>
);
