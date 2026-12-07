import { useEffect, useState } from "react";
import {
  isQuestionStarred,
  toggleStarQuestion,
  subscribeFavoritesChange,
} from "@/lib/favoritesStore";
import { play } from "@/lib/sound";
import { toast } from "sonner";
import type { Question } from "@/lib/queries";

export function StarQuestionButton({
  questionId,
  question,
  size = "md",
  className = "",
}: {
  questionId: string;
  question?: Question;
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  const [starred, setStarred] = useState(() => isQuestionStarred(questionId));

  useEffect(() => {
    setStarred(isQuestionStarred(questionId));
    return subscribeFavoritesChange(() => {
      setStarred(isQuestionStarred(questionId));
    });
  }, [questionId]);

  function handleToggle(e: React.MouseEvent) {
    e.stopPropagation();
    const next = toggleStarQuestion(questionId, question);
    setStarred(next);
    if (next) {
      play("reward");
      toast.success("⭐ تمت إضافة السؤال إلى اهتماماتي!");
    } else {
      play("click");
      toast.info("تمت إزالة السؤال من اهتماماتي");
    }
  }

  const dimensions =
    size === "sm" ? "h-7 w-7 text-xs" : size === "lg" ? "h-9 w-9 text-base" : "h-8 w-8 text-sm";

  return (
    <button
      type="button"
      onClick={handleToggle}
      title={starred ? "محفوظ في اهتماماتي (اضغط للإزالة)" : "إضافة إلى اهتماماتي ⭐"}
      aria-label={starred ? "إزالة من اهتماماتي" : "إضافة إلى اهتماماتي"}
      className={`group relative inline-flex items-center justify-center rounded-xl transition-all duration-200 active:scale-90 ${
        starred
          ? "bg-amber-400/20 text-amber-500 border border-amber-400/50 shadow-sm"
          : "bg-muted/60 text-muted-foreground/60 border border-border/70 hover:text-amber-500 hover:bg-amber-400/10 hover:border-amber-400/40"
      } ${dimensions} ${className}`}
    >
      <span
        className={`transition-transform duration-200 inline-block leading-none ${
          starred ? "scale-110 drop-shadow-[0_0_4px_rgba(245,158,11,0.5)]" : "group-hover:scale-110"
        }`}
      >
        {starred ? "⭐" : "☆"}
      </span>
    </button>
  );
}
