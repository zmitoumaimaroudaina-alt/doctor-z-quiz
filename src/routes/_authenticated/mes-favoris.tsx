import { pageMetadata } from "@/lib/metadata";
import { createFileRoute } from "@tanstack/react-router";
import { useState, useEffect, useMemo } from "react";
import { AppShell, PageTitle } from "@/components/AppShell";
import { Practice } from "@/components/Practice";
import { StarQuestionButton } from "@/components/StarQuestionButton";
import { AiExplain } from "@/components/AiExplain";
import { Button } from "@/components/ui/button";
import {
  getStarredQuestions,
  clearAllStarredQuestions,
  subscribeFavoritesChange,
} from "@/lib/favoritesStore";
import { getBundledKey, type BundledQuestion } from "@/lib/medicalData";
import { getKeyOverride, getQuestionOverride } from "@/lib/questionOverrides";
import { play } from "@/lib/sound";
import { toast } from "sonner";

export const Route = createFileRoute("/_authenticated/mes-favoris")({
  head: () =>
    pageMetadata(
      "اهتماماتي - Questions Enregistrées",
      "Banque de questions médicales favorites et enregistrées pour révision.",
    ),
  component: MesFavoris,
});

function MesFavoris() {
  const [tick, setTick] = useState(0);
  const [mode, setMode] = useState<"review" | "practice">("review");
  const [search, setSearch] = useState("");
  const [revealedMap, setRevealedMap] = useState<Record<string, boolean>>({});

  useEffect(() => {
    return subscribeFavoritesChange(() => setTick((t) => t + 1));
  }, []);

  const starredQuestions: BundledQuestion[] = useMemo(() => {
    return getStarredQuestions();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick]);

  const filteredQuestions = useMemo(() => {
    let list = starredQuestions;
    if (search.trim()) {
      const q = search.toLowerCase().trim();
      list = list.filter(
        (item) =>
          item.stem.toLowerCase().includes(q) ||
          (item.case_text && item.case_text.toLowerCase().includes(q)) ||
          item.id.toLowerCase().includes(q),
      );
    }
    return list;
  }, [starredQuestions, search]);

  const toggleReveal = (id: string) => {
    play("click");
    setRevealedMap((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleClearAll = () => {
    if (starredQuestions.length === 0) return;
    if (window.confirm("هل أنت متأكد من رغبتك في حذف جميع الأسئلة من اهتماماتك؟")) {
      clearAllStarredQuestions();
      toast.info("تم تفريغ قائمة الاهتمامات بنجاح.");
      play("click");
    }
  };

  return (
    <AppShell wide>
      <div className="space-y-6">
        <PageTitle
          title="⭐ اهتماماتي (Questions Enregistrées)"
          sub={`بنك الأسئلة المختارة والمفضلة لديك (${starredQuestions.length} سؤال محفوظ). يمكنك مراجعتها وحلها متى شئت دون التأثير على نقاطك أو قلوبك.`}
        />

        {/* Action Controls & Navigation Tabs */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between card-game p-4">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                play("click");
                setMode("review");
              }}
              className={`rounded-full px-4 py-2 text-xs sm:text-sm font-bold transition ${
                mode === "review"
                  ? "bg-primary text-primary-foreground shadow-pop"
                  : "bg-card border text-muted-foreground hover:bg-muted"
              }`}
            >
              📖 عرض الأسئلة والحلول ({filteredQuestions.length})
            </button>
            <button
              type="button"
              onClick={() => {
                if (starredQuestions.length === 0) {
                  toast.warning("أضف بعض الأسئلة أولاً عبر النجمة ⭐ لتتمكن من التدرب عليها.");
                  return;
                }
                play("click");
                setMode("practice");
              }}
              className={`rounded-full px-4 py-2 text-xs sm:text-sm font-bold transition ${
                mode === "practice"
                  ? "bg-hero text-primary-foreground shadow-pop"
                  : "bg-card border text-muted-foreground hover:bg-muted"
              }`}
            >
              🎯 بدء اختبار اهتماماتي (S'entraîner)
            </button>
          </div>

          {starredQuestions.length > 0 && mode === "review" && (
            <Button
              variant="outline"
              size="sm"
              onClick={handleClearAll}
              className="text-destructive hover:bg-destructive/10 text-xs font-semibold"
            >
              🗑️ تفريغ كل الاهتمامات
            </Button>
          )}
        </div>

        {starredQuestions.length === 0 ? (
          <div className="card-game p-10 text-center space-y-4">
            <div className="text-5xl">⭐</div>
            <h3 className="font-display text-xl font-bold">
              لا توجد أسئلة محفوظة في اهتماماتك بعد
            </h3>
            <p className="text-sm text-muted-foreground max-w-md mx-auto">
              أثناء حلك لأي امتحان، أو كويز درس، أو مراجعة أخطائك، اضغط على رمز <b>النجمة ☆</b> أعلى
              أي سؤال ليتحول إلى <b>⭐ ذهبية</b> ويُحفظ هنا تلقائياً لتعود إليه في أي وقت!
            </p>
          </div>
        ) : mode === "practice" ? (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-muted-foreground">
                تمرن تفاعلي على أسئلة اهتماماتك المخصصة ({starredQuestions.length} سؤال)
              </span>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setMode("review")}
                className="text-xs"
              >
                ← العودة لوضع العرض
              </Button>
            </div>
            <Practice
              key={`practice_favs_${tick}`}
              questions={starredQuestions.map((q) => ({
                id: q.id,
                stem: q.stem,
                case_text: q.case_text,
                options: q.options,
                pos: q.pos,
              }))}
            />
          </div>
        ) : (
          <div className="space-y-4">
            {/* Search filter */}
            <div className="relative">
              <input
                type="text"
                placeholder="🔍 ابحث في الأسئلة المحفوظة بكلمة مفتاحية (مثال: ECG, IDM, Insuffisance, Choc)..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full rounded-2xl border bg-card px-4 py-3 text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground hover:text-foreground"
                >
                  ✕ مسح
                </button>
              )}
            </div>

            {/* Questions list */}
            <div className="space-y-4">
              {filteredQuestions.map((rawQ, idx) => {
                const qOv = getQuestionOverride(rawQ.id);
                const kOv = getKeyOverride(rawQ.id);
                const q = {
                  ...rawQ,
                  stem: qOv?.stem ?? rawQ.stem,
                  case_text: qOv?.case_text !== undefined ? qOv.case_text : rawQ.case_text,
                  options: qOv?.options ?? rawQ.options,
                };
                const bundledKey = getBundledKey(q.id);
                const official = kOv?.correct ?? bundledKey.correct ?? [];
                const explanation =
                  kOv?.explanation !== undefined ? kOv.explanation : bundledKey.explanation;
                const note = kOv?.note !== undefined ? kOv.note : bundledKey.note;
                const isRevealed = !!revealedMap[q.id];

                return (
                  <div key={q.id} className="card-game p-5 space-y-3">
                    {q.case_text && (
                      <div className="whitespace-pre-line rounded-xl bg-secondary p-3 text-sm">
                        <b>Cas clinique · </b>
                        {q.case_text}
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="rounded-lg bg-primary-soft px-2.5 py-1 text-xs font-bold text-primary">
                          #{idx + 1}
                        </span>
                        <span className="text-xs text-muted-foreground font-mono">{q.id}</span>
                      </div>
                      <StarQuestionButton questionId={q.id} question={q} size="md" />
                    </div>

                    <p className="whitespace-pre-line font-medium leading-relaxed">{q.stem}</p>

                    {/* Options list */}
                    <div className="space-y-1.5 pt-1">
                      {q.options.map((opt) => {
                        const isOfficial = isRevealed && official.includes(opt.key);
                        return (
                          <div
                            key={opt.key}
                            className={`rounded-xl border p-2.5 text-sm transition ${
                              isOfficial
                                ? "border-success bg-success/15 font-semibold text-success-foreground"
                                : "bg-card/70 border-border"
                            }`}
                          >
                            <span className="font-bold mr-1.5">{opt.key}.</span>
                            <span>{opt.text}</span>
                            {isOfficial && (
                              <span className="ml-2 font-bold text-success">✅ (إجابة رسمية)</span>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {/* Reveal toggle button & Official solution */}
                    <div className="pt-2 flex flex-wrap items-center justify-between gap-2 border-t border-border">
                      <Button
                        variant={isRevealed ? "secondary" : "default"}
                        size="sm"
                        onClick={() => toggleReveal(q.id)}
                        className="text-xs font-semibold"
                      >
                        {isRevealed ? "🙈 إخفاء الحل الرسمي" : "💡 إظهار الحل الرسمي والشرح"}
                      </Button>

                      {isRevealed && (
                        <div className="text-xs font-bold text-success bg-success/10 px-3 py-1.5 rounded-lg">
                          الحل الرسمي: {official.join(", ") || "—"}
                        </div>
                      )}
                    </div>

                    {isRevealed && (
                      <div className="space-y-2 pt-2 animate-pop">
                        {explanation && (
                          <div className="rounded-xl bg-secondary/80 p-3 text-xs sm:text-sm whitespace-pre-line text-foreground/90">
                            <b>💡 التفسير الطبي للحل:</b> {explanation}
                          </div>
                        )}
                        {note && (
                          <div className="rounded-xl bg-warning/20 p-2.5 text-xs text-warning-foreground">
                            📝 ملاحظة هامة: {note}
                          </div>
                        )}
                        <AiExplain
                          questionId={q.id}
                          selected={[]}
                          question={{
                            id: q.id,
                            stem: q.stem,
                            case_text: q.case_text,
                            options: q.options,
                            pos: q.pos,
                          }}
                          official={{
                            correct: official,
                            explanation: explanation || "",
                            note: note || null,
                          }}
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </AppShell>
  );
}
