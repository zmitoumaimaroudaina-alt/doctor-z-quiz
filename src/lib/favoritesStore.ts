import type { Question } from "@/lib/queries";
import { getBundledQuestion } from "@/lib/medicalData";

const STORAGE_KEY_IDS = "doctorz_favorites_v1";
const STORAGE_KEY_CUSTOM = "doctorz_favorite_custom_questions_v1";

type Listener = () => void;
const listeners = new Set<Listener>();

function notifyListeners() {
  listeners.forEach((l) => {
    try {
      l();
    } catch (e) {
      console.error("Error in favorites listener:", e);
    }
  });
}

export function subscribeFavoritesChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getStarredQuestionIds(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY_IDS);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function getStoredCustomQuestions(): Record<string, Question> {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(STORAGE_KEY_CUSTOM);
    if (!raw) return {};
    return JSON.parse(raw) as Record<string, Question>;
  } catch {
    return {};
  }
}

export function isQuestionStarred(questionId: string): boolean {
  if (!questionId) return false;
  const ids = getStarredQuestionIds();
  return ids.includes(questionId);
}

export function toggleStarQuestion(questionId: string, customQuestion?: Question): boolean {
  if (typeof window === "undefined" || !questionId) return false;
  const ids = getStarredQuestionIds();
  const exists = ids.includes(questionId);

  let nextIds: string[];
  let nextState: boolean;

  if (exists) {
    nextIds = ids.filter((id) => id !== questionId);
    nextState = false;

    // Also remove from custom questions store if present
    const custom = getStoredCustomQuestions();
    if (custom[questionId]) {
      delete custom[questionId];
      try {
        localStorage.setItem(STORAGE_KEY_CUSTOM, JSON.stringify(custom));
      } catch {
        // ignore
      }
    }
  } else {
    nextIds = [questionId, ...ids];
    nextState = true;

    // If a custom question was provided (e.g. from generated lesson quiz), store it
    if (customQuestion) {
      const custom = getStoredCustomQuestions();
      custom[questionId] = customQuestion;
      try {
        localStorage.setItem(STORAGE_KEY_CUSTOM, JSON.stringify(custom));
      } catch {
        // ignore
      }
    }
  }

  try {
    localStorage.setItem(STORAGE_KEY_IDS, JSON.stringify(nextIds));
  } catch (e) {
    console.error("Failed to update favorites store:", e);
  }

  notifyListeners();
  return nextState;
}

export function removeStarredQuestion(questionId: string) {
  if (typeof window === "undefined" || !questionId) return;
  const ids = getStarredQuestionIds();
  if (!ids.includes(questionId)) return;

  const nextIds = ids.filter((id) => id !== questionId);
  try {
    localStorage.setItem(STORAGE_KEY_IDS, JSON.stringify(nextIds));
  } catch {
    // ignore
  }

  const custom = getStoredCustomQuestions();
  if (custom[questionId]) {
    delete custom[questionId];
    try {
      localStorage.setItem(STORAGE_KEY_CUSTOM, JSON.stringify(custom));
    } catch {
      // ignore
    }
  }

  notifyListeners();
}

export function clearAllStarredQuestions() {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(STORAGE_KEY_IDS);
    localStorage.removeItem(STORAGE_KEY_CUSTOM);
  } catch {
    // ignore
  }
  notifyListeners();
}

export function getStarredQuestions(): Question[] {
  const ids = getStarredQuestionIds();
  if (!ids.length) return [];

  const custom = getStoredCustomQuestions();
  const result: Question[] = [];

  for (const id of ids) {
    const bundled = getBundledQuestion(id);
    if (bundled) {
      result.push(bundled);
    } else if (custom[id]) {
      result.push(custom[id]);
    }
  }

  return result;
}
