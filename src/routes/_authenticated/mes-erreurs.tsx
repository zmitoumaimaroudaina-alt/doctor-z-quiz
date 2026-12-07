import { pageMetadata } from "@/lib/metadata";
import { createFileRoute } from "@tanstack/react-router";
import { useState, useMemo, useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";
import { AppShell, PageTitle } from "@/components/AppShell";
import { Practice } from "@/components/Practice";
import { StarQuestionButton } from "@/components/StarQuestionButton";
import { ClinicalMistakesSummary } from "@/components/ClinicalMistakesSummary";
import { AiExplain } from "@/components/AiExplain";
import { Button } from "@/components/ui/button";
import {
  getStoredMistakeQuestions,
  removeQuestionMistake,
  clearAllQuestionMistakes,
  getBundledKey,
  type BundledQuestion,
} from "@/lib/medicalData";
import { getKeyOverride, getQuestionOverride } from "@/lib/questionOverrides";
import { play } from "@/lib/sound";
import { toast } from "sonner";

export const Route = createFileRoute("/_authenticated/mes-erreurs")({
  head: () =>
    pageMetadata(
      "Mes erreurs précédentes - أخطائي",
      "Historique complet, analyse clinique et révision des erreurs médicales.",
    ),
  component: MesErreurs,
});

function MesErreurs() {
  const [mode, setMode] = useState<"review" | "practice">("review");
  const [search, setSearch] = useState("");
  const [tick, setTick] = useState(0);
  const [remoteMistakes, setRemoteMistakes] = useState<BundledQuestion[]>([]);
  const [revealedMap, setRevealedMap] = useState<Record<string, boolean>>({});

  // Fetch optional remote mistakes if Supabase is connected
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const { data: m } = await supabase
          .from("question_mistakes")
          .select("question_id, corrected_at, wrong_count")
          .order("last_wrong_at", { ascending: false })
          .limit(200);

        const ids = (m ?? []).map((x) => x.question_id);
        if (ids.length && active) {
          const { data: qs } = await supabase.from("questions").select("*").in("id", ids);
          if (qs && qs.length) {
            const mapped = qs.map((q) => ({
              id: q.id,
              pos: q.pos || 1,
              stem: q.stem,
              case_text: q.case_text,
              options: Array.isArray(q.options) ? q.options : [],
            }));
            setRemoteMistakes(mapped);
          }
        }
      } catch {
        // local storage fallback takes over
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const allMistakeQuestions: BundledQuestion[] = useMemo(() => {
    const local = getStoredMistakeQuestions();
    const map = new Map<string, BundledQuestion>();
    for (const q of local) {
      map.set(q.id, q);
    }
    for (const q of remoteMistakes) {
      if (!map.has(q.id)) {
        map.set(q.id, q);
      }
    }
    return Array.from(map.values());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick, remoteMistakes]);

  const filteredMistakes = useMemo(() => {
    let list = allMistakeQuestions;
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
  }, [allMistakeQuestions, search]);

  const handleRemoveMistake = (questionId: string) => {
    removeQuestionMistake(questionId);
    setTick((t) => t + 1);
    toast.success("✅ تم تصحيح الخطأ وحذفه من قائمتك!");
    play("correct");
  };

  const handleClearAll = () => {
    if (allMistakeQuestions.length === 0) return;
    if (window.confirm("هل أنت متأكد من مسح جميع الأسئلة من سجل أخطائك؟")) {
      clearAllQuestionMistakes();
      setRemoteMistakes([]);
      setTick((t) => t + 1);
      toast.info("تم تفريغ سجل الأخطاء بنجاح.");
      play("click");
    }
  };

  const toggleReveal = (id: string) => {
    play("click");
    setRevealedMap((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const mistakePayloadForSummary = useMemo(() => {
    return allMistakeQuestions.map((q) => {
      const key = getBundledKey(q.id);
      return {
        questionId: q.id,
        pos: q.pos,
        stem: q.stem,
        caseText: q.case_text,
        selected: [],
        official: key.correct,
        explanation: key.explanation,
        note: key.note,
      };
    });
  }, [allMistakeQuestions]);

  return (
    <AppShell wide>
      <div className="space-y-6">
        <PageTitle
          title="📚 QCM أخطائي السابقة (Banque d'Erreurs)"
          sub={`سجل أخطائك المتراكمة (${allMistakeQuestions.length} سؤال للتحسين). مراجعتها تضمن عدم تكرار الفخاخ الامتحانية.`}
        />

        {/* Clinical mistakes diagnostic summary if mistakes exist */}
        {allMistakeQuestions.length > 0 && (
          <ClinicalMistakesSummary
            mistakes={mistakePayloadForSummary}
            score={Math.max(0, 20 - allMistakeQuestions.length * 0.5)}
            total={Math.max(allMistakeQuestions.length, 20)}
          />
        )}

        {/* Navigation & Mode Controls */}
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
              📖 قائمة الأخطاء وتفسيراتها ({filteredMistakes.length})
            </button>
            <button
              type="button"
              onClick={() => {
                if (allMistakeQuestions.length === 0) {
                  toast.warning("لا توجد أخطاء مسجلة لإعادة التمرن عليها!");
                  return;
                }
                play("click");
                setMode("practice");
              }}
              className={`rounded-full px-4 py-2 text-xs sm:text-sm font-bold transition ${
                mode === "practice"
                  ? "bg-destructive text-destructive-foreground shadow-pop"
                  : "bg-card border text-muted-foreground hover:bg-muted"
              }`}
            >
              🔁 إعادة التمرن على الأخطاء (S'entraîner)
            </button>
          </div>

          {allMistakeQuestions.length > 0 && mode === "review" && (
            <Button
              variant="outline"
              size="sm"
              onClick={handleClearAll}
              className="text-destructive hover:bg-destructive/10 text-xs font-semibold"
            >
              🗑️ مسح كل الأخطاء
            </Button>
          )}
        </div>

        {allMistakeQuestions.length === 0 ? (
          <div className="card-game p-10 text-center space-y-4">
            <div className="text-5xl">🎉</div>
            <h3 className="font-display text-xl font-bold">لا توجد أخطاء مسجلة حالياً!</h3>
            <p className="text-sm text-muted-foreground max-w-md mx-auto">
              ممتاز! عندما تجيب على أي سؤال بشكل خاطئ في الامتحانات الشاملة أو اختبارات المواد أو
              كويزات الدروس، سيُسجل هنا تلقائياً لتقوم بمراجعته وتثبيته.
            </p>
          </div>
        ) : mode === "practice" ? (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-muted-foreground">
                إعادة المحاولة على {allMistakeQuestions.length} سؤال خطأ سابق
              </span>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setMode("review")}
                className="text-xs"
              >
                ← العودة لوضع القائمة
              </Button>
            </div>
            <Practice
              key={`practice_mistakes_${tick}`}
              questions={allMistakeQuestions.map((q) => ({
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
            {/* Search Filter */}
            <div className="relative">
              <input
                type="text"
                placeholder="🔍 ابحث في أخطائك بكلمة أو مفهوم طبي (مثل: OAP, Angor, ECG, Troponine)..."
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

            {/* Mistake Items */}
            <div className="space-y-4">
              {filteredMistakes.map((rawQ, idx) => {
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
                        <span className="rounded-lg bg-destructive/15 px-2.5 py-1 text-xs font-bold text-destructive">
                          خطأ #{idx + 1}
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

                    {/* Actions: reveal solution & mark as understood */}
                    <div className="pt-2 flex flex-wrap items-center justify-between gap-2 border-t border-border">
                      <div className="flex gap-2">
                        <Button
                          variant={isRevealed ? "secondary" : "default"}
                          size="sm"
                          onClick={() => toggleReveal(q.id)}
                          className="text-xs font-semibold"
                        >
                          {isRevealed ? "🙈 إخفاء الشرح" : "💡 كشف الحل الصحيح والشرح"}
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => handleRemoveMistake(q.id)}
                          className="text-xs font-semibold text-success border-success/40 hover:bg-success/10"
                        >
                          ✅ تم فهم السؤال وتصحيحه
                        </Button>
                      </div>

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
                            📝 فخ امتحاني وملاحظة: {note}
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
