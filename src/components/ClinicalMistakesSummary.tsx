import { useState } from "react";
import { toast } from "sonner";
import { play } from "@/lib/sound";
import { toggleStarQuestion, isQuestionStarred } from "@/lib/favoritesStore";
import { StarQuestionButton } from "@/components/StarQuestionButton";

export type MistakeAnalysisItem = {
  questionId: string;
  pos?: number;
  stem: string;
  caseText?: string | null;
  selected: string[];
  official: string[];
  explanation?: string;
  note?: string | null;
  options?: Array<{ key: string; text: string }>;
};

function extractClinicalDomain(stem: string): { label: string; emoji: string } {
  const s = stem.toLowerCase();
  if (s.includes("ecg") || s.includes("infarctus") || s.includes("sca") || s.includes("coronair")) {
    return { label: "Cardiologie · ECG & Syndromes Coronariens", emoji: "🫀" };
  }
  if (
    s.includes("valvulopathie") ||
    s.includes("souffle") ||
    s.includes("mitral") ||
    s.includes("aortique")
  ) {
    return { label: "Sémiologie Cardiaque · Valvulopathies & Souffles", emoji: "🩺" };
  }
  if (
    s.includes("choc") ||
    s.includes("oap") ||
    s.includes("hémodynamique") ||
    s.includes("poumon")
  ) {
    return { label: "Urgences & Hémodynamique · États de Choc & OAP", emoji: "⚡" };
  }
  if (
    s.includes("déshydratation") ||
    s.includes("eau") ||
    s.includes("natrémie") ||
    s.includes("dénutrition") ||
    s.includes("œdème")
  ) {
    return { label: "Physiopathologie · Troubles Hydro-électrolytiques & Échanges", emoji: "🧪" };
  }
  if (
    s.includes("lipide") ||
    s.includes("lipoprotéine") ||
    s.includes("statine") ||
    s.includes("cholestérol") ||
    s.includes("glycolyse")
  ) {
    return { label: "Biochimie Clinique · Métabolisme & Biomarqueurs", emoji: "🔬" };
  }
  if (
    s.includes("scanner") ||
    s.includes("échographie") ||
    s.includes("rayons x") ||
    s.includes("ultrasons")
  ) {
    return { label: "Radiologie & Imagerie Médicale", emoji: "🩻" };
  }
  if (
    s.includes("psychologie") ||
    s.includes("médecin malade") ||
    s.includes("psychiatrique") ||
    s.includes("communication")
  ) {
    return { label: "Psychologie Médicale & Relation Médecin-Malade", emoji: "🧠" };
  }
  return { label: "Sémiologie & Diagnostic Clinique", emoji: "📋" };
}

function generateHighYieldPearl(m: MistakeAnalysisItem): string {
  if (m.explanation && m.explanation.trim().length > 10) {
    return m.explanation
      .split("\n")[0]
      .replace(/^Matière\s*:\s*.*?\.\s*/i, "")
      .trim();
  }
  const domain = extractClinicalDomain(m.stem);
  return `الجواب الرسمي المعتمد هو [${m.official.join(", ")}]. يُنصح بمراجعة القواعد التشخيصية الأساسية في محور ${domain.label}.`;
}

function isTrapQuestion(stem: string): string | null {
  const s = stem.toLowerCase();
  if (
    s.includes("1rf") ||
    s.includes("réponse fausse") ||
    s.includes("sauf un") ||
    s.includes("sauf une")
  ) {
    return "⚠️ فخ السؤال السلبي (RF / Sauf): انتبه جيداً لاختيار العبارة الخاطئة وليس الصحيحة.";
  }
  if (s.includes("la ou les rj") || s.includes("la ou les réponses justes")) {
    return "💡 سؤال متعدد الخيارات (Plusieurs RJ): قد يحتوي على أكثر من خيار صحيح.";
  }
  return null;
}

export function ClinicalMistakesSummary({
  mistakes,
  score,
  total,
  onRetryMistakes,
}: {
  mistakes: MistakeAnalysisItem[];
  score: number;
  total: number;
  onRetryMistakes?: () => void;
}) {
  const [copied, setCopied] = useState(false);

  if (mistakes.length === 0) {
    return (
      <section className="card-game p-6 bg-success/10 border-2 border-success/30 rounded-2xl animate-pop text-center space-y-2">
        <div className="text-4xl">🏆</div>
        <h3 className="font-display text-xl font-bold text-success">
          إتقان سريري كامل بنسبة 100% بدون أي خطأ !
        </h3>
        <p className="ar text-sm text-muted-foreground max-w-xl mx-auto">
          أحسنت صنعاً! جميع إجاباتك كانت مطابقة للحلول الرسمية بدقة. تم تثبيت المفاهيم التشخيصية
          والعلاجية لهذا الاختبار بنجاح تام.
        </p>
      </section>
    );
  }

  // Group mistakes by clinical domain
  const domainMap = new Map<
    string,
    { domain: { label: string; emoji: string }; items: MistakeAnalysisItem[] }
  >();
  mistakes.forEach((m) => {
    const d = extractClinicalDomain(m.stem);
    const key = d.label;
    if (!domainMap.has(key)) {
      domainMap.set(key, { domain: d, items: [] });
    }
    domainMap.get(key)!.items.push(m);
  });
  const groupedDomains = Array.from(domainMap.values());

  function handleBatchStarAll() {
    let newlyStarredCount = 0;
    mistakes.forEach((m) => {
      if (!isQuestionStarred(m.questionId)) {
        toggleStarQuestion(m.questionId);
        newlyStarredCount++;
      }
    });
    play("reward");
    if (newlyStarredCount > 0) {
      toast.success(`⭐ تمت إضافة ${newlyStarredCount} سؤال خطأ إلى "اهتماماتي" بنجاح!`);
    } else {
      toast.info("جميع هذه الأسئلة موجودة بالفعل في اهتماماتك.");
    }
  }

  function handleCopySummary() {
    play("click");
    const lines = [
      `📋 ملخص مراجعة وتصحيح الأخطاء — (${mistakes.length} أخطاء من ${total}):`,
      `النتيجة العامة: ${score.toFixed(2)} / 20\n`,
      ...mistakes.map((m, idx) => {
        const pearl = generateHighYieldPearl(m);
        return `${idx + 1}) Q${m.pos ?? idx + 1}: ${m.stem.slice(0, 80).replace(/\n/g, " ")}\n   • إجابتي: ${m.selected.join(", ") || "بدون إجابة"} | الحل الرسمي: ${m.official.join(", ")}\n   • الملاحظة: ${pearl}\n`;
      }),
    ];
    void navigator.clipboard.writeText(lines.join("\n"));
    setCopied(true);
    toast.success("📋 تم نسخ ملخص الأخطاء والملاحظات بنجاح إلى الحافظة!");
    setTimeout(() => setCopied(false), 3000);
  }

  return (
    <section className="card-game p-5 sm:p-6 border-2 border-primary/30 bg-primary/5 rounded-2xl animate-pop space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-primary/20 pb-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-2xl">🩺</span>
            <h3 className="font-display text-xl font-bold text-foreground">
              ملخص تصحيح الأخطاء والملاحظات السريرية
            </h3>
          </div>
          <p className="ar text-xs sm:text-sm text-muted-foreground mt-1">
            تحليل ذكي مخصص حسب إجاباتك ({mistakes.length} أسئلة تحتاج تثبيتاً) لمساعدتك على عدم تكرار
            الخطأ.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleBatchStarAll}
            className="flex items-center gap-1.5 rounded-xl border border-amber-400/50 bg-amber-400/15 px-3 py-1.5 text-xs font-bold text-amber-900 hover:bg-amber-400/25 transition active:scale-95"
            title="حفظ كل الأسئلة الخاطئة في اهتماماتي بنقرة واحدة"
          >
            <span>⭐</span>
            <span className="ar">حفظ الأخطاء في اهتماماتي</span>
          </button>

          <button
            type="button"
            onClick={handleCopySummary}
            className="flex items-center gap-1.5 rounded-xl border border-border bg-card px-3 py-1.5 text-xs font-semibold text-muted-foreground hover:text-foreground transition active:scale-95"
          >
            <span>{copied ? "✓" : "📋"}</span>
            <span className="ar">{copied ? "تم النسخ" : "نسخ الملخص"}</span>
          </button>

          {onRetryMistakes && (
            <button
              type="button"
              onClick={onRetryMistakes}
              className="flex items-center gap-1.5 rounded-xl bg-hero px-3.5 py-1.5 text-xs font-bold text-primary-foreground shadow-pop hover:brightness-105 transition active:scale-95"
            >
              <span>🔄</span>
              <span className="ar">إعادة حل الأخطاء فقط</span>
            </button>
          )}
        </div>
      </div>

      {/* Domain Insights Pill Row */}
      <div className="space-y-2">
        <span className="text-xs font-bold text-muted-foreground block">
          محاور الأخطاء المرصودة ({groupedDomains.length} محاور سريرية) :
        </span>
        <div className="flex flex-wrap gap-2">
          {groupedDomains.map((g) => (
            <div
              key={g.domain.label}
              className="flex items-center gap-1.5 rounded-full border border-primary/25 bg-card px-3 py-1 text-xs font-semibold shadow-xs"
            >
              <span>{g.domain.emoji}</span>
              <span>{g.domain.label}</span>
              <span className="rounded-full bg-destructive/15 text-destructive px-1.5 py-0.2 text-[10px] font-bold">
                {g.items.length} {g.items.length > 1 ? "أخطاء" : "خطأ"}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Mistake Items Grid */}
      <div className="space-y-3 pt-2">
        <span className="text-xs font-bold text-muted-foreground block">
          تفاصيل الأخطاء والخلاصة الذهبية لكل سؤال :
        </span>

        {mistakes.map((m, idx) => {
          const trapNotice = isTrapQuestion(m.stem);
          const domain = extractClinicalDomain(m.stem);
          const pearl = generateHighYieldPearl(m);

          return (
            <div
              key={m.questionId || idx}
              className="rounded-2xl border border-border/80 bg-card p-4 space-y-2.5 shadow-xs transition hover:border-primary/40"
            >
              {/* Top metadata */}
              <div className="flex items-start justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-lg bg-primary-soft px-2 py-0.5 text-xs font-bold text-primary">
                    Q{m.pos ?? idx + 1}
                  </span>
                  <span className="rounded-md bg-muted px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">
                    {domain.emoji} {domain.label.split("·")[0].trim()}
                  </span>
                  {trapNotice && (
                    <span className="rounded-md bg-amber-500/15 text-amber-900 border border-amber-400/40 px-2 py-0.5 text-[10px] font-bold">
                      فخ امتحاني ⚠️
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <StarQuestionButton questionId={m.questionId} size="sm" />
                </div>
              </div>

              {/* Case text if present */}
              {m.caseText && (
                <div className="text-xs bg-muted/60 p-2.5 rounded-xl border border-border/60 text-muted-foreground">
                  <b>حالة سريرية (Cas clinique) : </b> {m.caseText}
                </div>
              )}

              {/* Question Stem */}
              <p className="font-semibold text-sm leading-relaxed text-foreground">{m.stem}</p>

              {/* Comparison pills */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                <div className="rounded-xl bg-destructive/10 border border-destructive/20 p-2.5 flex items-center justify-between">
                  <span className="text-muted-foreground">إجابتك المسجلة:</span>
                  <span className="font-bold text-destructive">
                    {m.selected.length > 0 ? m.selected.join(", ") : "⏭ لم تجب"}
                  </span>
                </div>
                <div className="rounded-xl bg-success/10 border border-success/30 p-2.5 flex items-center justify-between">
                  <span className="text-muted-foreground">الإجابة الرسمية الصحيحة:</span>
                  <span className="font-bold text-success">✅ {m.official.join(", ") || "—"}</span>
                </div>
              </div>

              {/* Trap warning if applicable */}
              {trapNotice && (
                <div className="ar text-[11px] font-bold text-amber-900 bg-amber-500/10 border border-amber-400/30 rounded-xl p-2">
                  {trapNotice}
                </div>
              )}

              {/* High-yield clinical pearl / takeaway */}
              <div className="rounded-xl bg-primary-soft/60 border border-primary/20 p-3 text-xs leading-relaxed space-y-1">
                <div className="font-bold text-primary flex items-center gap-1">
                  <span>💡</span>
                  <span>الملاحظة السريرية الذهبية (Règle d'or) :</span>
                </div>
                <p className="text-foreground/90 whitespace-pre-line">{pearl}</p>
                {m.note && (
                  <p className="ar text-warning-foreground font-semibold pt-1 border-t border-primary/10">
                    📌 تنبيه الأستاذ: {m.note}
                  </p>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
