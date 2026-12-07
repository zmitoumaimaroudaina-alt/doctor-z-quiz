import medicalData from "@/data/medicalData.json";
import exam2025Raw from "@/data/exam2025.json";
import type { Option, Question, Subject } from "./queries";

export const UNIFIED_EXAM_NAME = "Unité 01 ; cardio 🫀 3 ème année med";

export type MedicalSubject = Subject;

export type MedicalCourse = {
  id: string;
  subject_id: number;
  title: string;
  sort: number;
  source_file: string;
  n: number;
};

export type MedicalExam = {
  id: string;
  title: string;
  unit: string;
  year: number;
  source_file: string;
  sort: number;
  n: number;
  subject_label?: string;
  exam_subjects: { subject_id: number }[];
  is_subject_exam?: boolean;
  subject_id?: number;
};

export type MedicalKey = {
  correct: string[];
  explanation: string;
  note: string | null;
};

type Exam2025RawQuestion = {
  id: number;
  subject: string;
  question: string;
  type?: string;
  statements?: Record<string, string>;
  options: Record<string, string>;
  answer: string;
  answer_text: string;
  context?: string;
};

type Exam2025RawFile = {
  exam: string;
  total_questions: number;
  questions: Exam2025RawQuestion[];
};

const exam2025Data = exam2025Raw as Exam2025RawFile;

const SUBJECT_2025_MAP: Record<string, { id: number; slug: string; label: string; emoji: string }> =
  {
    Physiopathologie: {
      id: 2,
      slug: "physiopathologie",
      label: "Physiopathologie",
      emoji: "🫀",
    },
    Biochimie: {
      id: 1,
      slug: "biochimie",
      label: "Biochimie",
      emoji: "🧪",
    },
    Radiologie: {
      id: 5,
      slug: "radiologie",
      label: "Radiologie",
      emoji: "🩻",
    },
    "Psychologie médicale": {
      id: 4,
      slug: "psychologie",
      label: "Psychologie médicale",
      emoji: "🧠",
    },
    "Sémiologie clinique": {
      id: 3,
      slug: "semiologie",
      label: "Sémiologie clinique",
      emoji: "🩺",
    },
    "Partie pratique (cas clinique)": {
      id: 9,
      slug: "pratique",
      label: "Partie pratique (cas clinique)",
      emoji: "🏥",
    },
  };

const baseSubjects = medicalData.subjects as MedicalSubject[];
const pratiqueSubject: MedicalSubject = {
  id: 9,
  slug: "pratique",
  name: "Partie pratique (cas clinique)",
  name_ar: "الجزء التطبيقي (حالة سريرية)",
  emoji: "🏥",
  sort: 9,
};
const subjectsList: MedicalSubject[] = baseSubjects.some((s) => s.id === 9)
  ? baseSubjects
  : [...baseSubjects, pratiqueSubject];

const baseCourses = medicalData.courses as MedicalCourse[];

const baseQuestionsMap = { ...(medicalData.questions as Record<string, Question>) };
const questionsByCourseMap = { ...(medicalData.questions_by_course as Record<string, Question[]>) };
const baseQuestionsByExamMap = { ...(medicalData.questions_by_exam as Record<string, Question[]>) };
const baseKeysMap = { ...(medicalData.keys as Record<string, MedicalKey>) };

// Build 2025 Full Exam Questions & Subject-divided Courses from attached UEI-1 2025/2026 JSON
const exam2025Questions: Question[] = [];
const exam2025BySubjectSlug = new Map<string, Question[]>();

for (const rawQ of exam2025Data.questions) {
  const mappedSubj = SUBJECT_2025_MAP[rawQ.subject] ?? {
    id: 3,
    slug: "semiologie",
    label: rawQ.subject,
    emoji: "🩺",
  };
  const qId = `uei1-2025-q${rawQ.id}`;
  const statementLines = rawQ.statements
    ? Object.entries(rawQ.statements)
        .map(([k, v]) => `${k}. ${v}`)
        .join("\n")
    : "";
  const fullStem = statementLines ? `${rawQ.question}\n\n${statementLines}` : rawQ.question;
  const cleanCaseText = rawQ.context
    ? rawQ.context.replace(/^Cas clinique\s*:\s*/i, "").trim()
    : null;
  const options: Option[] = Object.entries(rawQ.options).map(([key, text]) => ({
    key,
    text,
  }));

  const qObj: Question = {
    id: qId,
    pos: rawQ.id,
    case_text: cleanCaseText,
    stem: fullStem,
    options,
    source_file: `${UNIFIED_EXAM_NAME} · Session 2025/2026 (${rawQ.subject})`,
    source_page: rawQ.id,
    source_year: "2025",
    needs_review: false,
    exam_id: "exam-uei1-2025",
    course_id: `course-uei1-2025-${mappedSubj.slug}`,
  };

  baseQuestionsMap[qId] = qObj;
  exam2025Questions.push(qObj);

  const list = exam2025BySubjectSlug.get(mappedSubj.slug) ?? [];
  list.push({ ...qObj, pos: list.length + 1 });
  exam2025BySubjectSlug.set(mappedSubj.slug, list);

  const typeLabel =
    rawQ.type === "RF"
      ? "Type : Réponse Fausse (RF)"
      : rawQ.type === "RJ"
        ? "Type : Réponse Juste (RJ)"
        : "Type : QCM officiel";
  baseKeysMap[qId] = {
    correct: [rawQ.answer],
    explanation: `Matière : ${rawQ.subject} (${typeLabel}).\nRéponse officielle : ${rawQ.answer} — ${rawQ.answer_text}.`,
    note: `${rawQ.subject} · Examen 2025/2026`,
  };
}

// 1) In QCM Examens (Par Année): 2025 is ONE complete 60-minute exam containing ALL 70 questions across all subjects
baseQuestionsByExamMap["exam-uei1-2025"] = exam2025Questions;

const exam2025Full: MedicalExam = {
  id: "exam-uei1-2025",
  title: `${UNIFIED_EXAM_NAME} — 2025`,
  unit: UNIFIED_EXAM_NAME,
  year: 2025,
  source_file: exam2025Data.exam,
  sort: 0,
  n: exam2025Questions.length,
  subject_label: "Toutes les matières (70 QCM · 60 min)",
  is_subject_exam: false,
  exam_subjects: [
    { subject_id: 1 },
    { subject_id: 2 },
    { subject_id: 3 },
    { subject_id: 4 },
    { subject_id: 5 },
    { subject_id: 9 },
  ],
};

// 2) In QCM par Cours: keep 2025 divided cleanly by subject as courses
const exam2025SubjectCourses: MedicalCourse[] = Object.values(SUBJECT_2025_MAP).map((info, idx) => {
  const courseId = `course-uei1-2025-${info.slug}`;
  const qs = exam2025BySubjectSlug.get(info.slug) ?? [];
  questionsByCourseMap[courseId] = qs;
  return {
    id: courseId,
    subject_id: info.id,
    title: `Session 2025/2026 — ${info.label}`,
    sort: idx + 1,
    source_file: exam2025Data.exam,
    n: qs.length,
  };
});

const coursesList: MedicalCourse[] = [...exam2025SubjectCourses, ...baseCourses];

// 3) In QCM Examens (Par Matière): Dedicated subject-separated exams for 2025
const exam2025SubjectExams: MedicalExam[] = Object.values(SUBJECT_2025_MAP).map((info, idx) => {
  const examId = `exam-2025-subject-${info.id}`;
  const qs = (exam2025BySubjectSlug.get(info.slug) ?? []).map((q, qIdx) => ({
    ...q,
    pos: qIdx + 1,
    exam_id: examId,
    subject_id: info.id,
  }));
  baseQuestionsByExamMap[examId] = qs;
  return {
    id: examId,
    title: `${info.label} — Examen 2025`,
    unit: `${info.label} (2025)`,
    year: 2025,
    source_file: exam2025Data.exam,
    sort: idx + 1,
    n: qs.length,
    subject_label: `${info.label} (${qs.length} QCM)`,
    is_subject_exam: true,
    subject_id: info.id,
    exam_subjects: [{ subject_id: info.id }],
  };
});

// Normalize all pre-existing full year exams (all subjects combined)
const existingExamsNormalized: MedicalExam[] = (medicalData.exams as MedicalExam[]).map(
  (ex, i) => ({
    ...ex,
    title: `${UNIFIED_EXAM_NAME} — ${ex.year}`,
    unit: UNIFIED_EXAM_NAME,
    sort: 10 + i,
    is_subject_exam: false,
    subject_label: "Toutes les matières (examen complet)",
    exam_subjects: [
      { subject_id: 1 },
      { subject_id: 2 },
      { subject_id: 3 },
      { subject_id: 4 },
      { subject_id: 5 },
      { subject_id: 9 },
    ],
  }),
);

// 4) In QCM Examens (Par Matière): Dedicated subject-separated exams for 2024, 2023, 2022, 2021
const OLDER_EXAM_SLICES: Array<{
  year: number;
  baseExamId: string;
  subject_id: number;
  label: string;
  from: number;
  to: number;
}> = [
  // 2024 (bd527cfb-de08-5010-b8c6-b505a6cc7e02)
  {
    year: 2024,
    baseExamId: "bd527cfb-de08-5010-b8c6-b505a6cc7e02",
    subject_id: 3,
    label: "Sémiologie",
    from: 0,
    to: 25,
  },
  {
    year: 2024,
    baseExamId: "bd527cfb-de08-5010-b8c6-b505a6cc7e02",
    subject_id: 4,
    label: "Psychologie Médicale",
    from: 26,
    to: 29,
  },
  {
    year: 2024,
    baseExamId: "bd527cfb-de08-5010-b8c6-b505a6cc7e02",
    subject_id: 2,
    label: "Physiopathologie",
    from: 30,
    to: 41,
  },
  {
    year: 2024,
    baseExamId: "bd527cfb-de08-5010-b8c6-b505a6cc7e02",
    subject_id: 5,
    label: "Radiologie",
    from: 42,
    to: 50,
  },
  {
    year: 2024,
    baseExamId: "bd527cfb-de08-5010-b8c6-b505a6cc7e02",
    subject_id: 1,
    label: "Biochimie",
    from: 51,
    to: 59,
  },

  // 2023 (1102180d-4a86-5fbd-bcba-a0861b89e403)
  {
    year: 2023,
    baseExamId: "1102180d-4a86-5fbd-bcba-a0861b89e403",
    subject_id: 3,
    label: "Sémiologie",
    from: 0,
    to: 27,
  },
  {
    year: 2023,
    baseExamId: "1102180d-4a86-5fbd-bcba-a0861b89e403",
    subject_id: 4,
    label: "Psychologie Médicale",
    from: 28,
    to: 31,
  },
  {
    year: 2023,
    baseExamId: "1102180d-4a86-5fbd-bcba-a0861b89e403",
    subject_id: 5,
    label: "Radiologie",
    from: 32,
    to: 37,
  },
  {
    year: 2023,
    baseExamId: "1102180d-4a86-5fbd-bcba-a0861b89e403",
    subject_id: 2,
    label: "Physiopathologie",
    from: 38,
    to: 51,
  },
  {
    year: 2023,
    baseExamId: "1102180d-4a86-5fbd-bcba-a0861b89e403",
    subject_id: 1,
    label: "Biochimie",
    from: 52,
    to: 56,
  },

  // 2022 (b2b192f1-8122-5589-a5fc-9e0048f9b58a)
  {
    year: 2022,
    baseExamId: "b2b192f1-8122-5589-a5fc-9e0048f9b58a",
    subject_id: 3,
    label: "Sémiologie",
    from: 0,
    to: 53,
  },
  {
    year: 2022,
    baseExamId: "b2b192f1-8122-5589-a5fc-9e0048f9b58a",
    subject_id: 5,
    label: "Radiologie",
    from: 54,
    to: 59,
  },
  {
    year: 2022,
    baseExamId: "b2b192f1-8122-5589-a5fc-9e0048f9b58a",
    subject_id: 2,
    label: "Physiopathologie",
    from: 60,
    to: 75,
  },
  {
    year: 2022,
    baseExamId: "b2b192f1-8122-5589-a5fc-9e0048f9b58a",
    subject_id: 1,
    label: "Biochimie",
    from: 76,
    to: 88,
  },
  {
    year: 2022,
    baseExamId: "b2b192f1-8122-5589-a5fc-9e0048f9b58a",
    subject_id: 4,
    label: "Psychologie Médicale",
    from: 89,
    to: 95,
  },

  // 2021 (8d9c6977-cbae-5f91-8a0a-a0740b004959)
  {
    year: 2021,
    baseExamId: "8d9c6977-cbae-5f91-8a0a-a0740b004959",
    subject_id: 2,
    label: "Physiopathologie",
    from: 0,
    to: 12,
  },
  {
    year: 2021,
    baseExamId: "8d9c6977-cbae-5f91-8a0a-a0740b004959",
    subject_id: 1,
    label: "Biochimie",
    from: 13,
    to: 22,
  },
  {
    year: 2021,
    baseExamId: "8d9c6977-cbae-5f91-8a0a-a0740b004959",
    subject_id: 5,
    label: "Radiologie",
    from: 23,
    to: 27,
  },
  {
    year: 2021,
    baseExamId: "8d9c6977-cbae-5f91-8a0a-a0740b004959",
    subject_id: 3,
    label: "Sémiologie",
    from: 28,
    to: 59,
  },
];

const olderSubjectExams: MedicalExam[] = OLDER_EXAM_SLICES.map((slice, idx) => {
  const baseQs = baseQuestionsByExamMap[slice.baseExamId] ?? [];
  const rawSliced = baseQs.slice(slice.from, slice.to + 1);
  const examId = `exam-${slice.year}-subject-${slice.subject_id}`;
  const qs = rawSliced.map((q, qIdx) => ({
    ...q,
    pos: qIdx + 1,
    exam_id: examId,
    subject_id: slice.subject_id,
  }));
  baseQuestionsByExamMap[examId] = qs;
  return {
    id: examId,
    title: `${slice.label} — Examen ${slice.year}`,
    unit: `${slice.label} (${slice.year})`,
    year: slice.year,
    source_file: "CopyWall-Pdf_UEI_01.pdf",
    sort: 100 + idx,
    n: qs.length,
    subject_label: `${slice.label} (${qs.length} QCM)`,
    is_subject_exam: true,
    subject_id: slice.subject_id,
    exam_subjects: [{ subject_id: slice.subject_id }],
  };
});

const examsList: MedicalExam[] = [
  exam2025Full,
  ...existingExamsNormalized,
  ...exam2025SubjectExams,
  ...olderSubjectExams,
].sort((a, b) => b.year - a.year || a.sort - b.sort);

const questionsMap = baseQuestionsMap;
const questionsByExamMap = baseQuestionsByExamMap;
const keysMap = baseKeysMap;

import { getKeyOverride, getQuestionOverride } from "./questionOverrides";

export function normalizeExamTitle(exam: {
  title: string;
  year?: number;
  unit?: string | null;
  is_subject_exam?: boolean;
}) {
  if (exam.is_subject_exam || exam.title.includes("— Examen")) return exam.title;
  if (exam.title.includes(UNIFIED_EXAM_NAME)) return exam.title;
  return `${UNIFIED_EXAM_NAME} — ${exam.year ?? 2025}`;
}

function applyQuestionOverride(q: Question): Question {
  const ov = getQuestionOverride(q.id);
  if (!ov) return q;
  return {
    ...q,
    ...(ov.stem !== undefined ? { stem: ov.stem } : {}),
    ...(ov.case_text !== undefined ? { case_text: ov.case_text } : {}),
    ...(ov.options !== undefined ? { options: ov.options } : {}),
    ...(ov.needs_review !== undefined ? { needs_review: ov.needs_review } : {}),
  };
}

export function getBundledSubjects(): MedicalSubject[] {
  return subjectsList;
}

export function getBundledCourses(): MedicalCourse[] {
  return coursesList;
}

export function getBundledCourse(courseId: string) {
  const course = coursesList.find((c) => c.id === courseId);
  const questions = (questionsByCourseMap[courseId] ?? []).map(applyQuestionOverride);
  const subject = subjectsList.find((s) => s.id === course?.subject_id);
  return {
    course: course ? { ...course, subjects: subject ? { name: subject.name } : null } : null,
    questions,
  };
}

export function getBundledExams(): MedicalExam[] {
  return examsList;
}

export function getBundledExam(examId: string) {
  const exam = examsList.find((e) => e.id === examId);
  const questions = (questionsByExamMap[examId] ?? []).map(applyQuestionOverride);
  return {
    exam,
    questions,
  };
}

export function getBundledQuestion(id: string): Question | undefined {
  const q = questionsMap[id];
  return q ? applyQuestionOverride(q) : undefined;
}

export function getRawBundledQuestion(id: string): Question | undefined {
  return questionsMap[id];
}

export function getRawBundledKey(id: string): MedicalKey {
  return keysMap[id] ?? { correct: ["A"], explanation: "Réponse officielle validée.", note: null };
}

export function getAllBundledQuestions(): Question[] {
  return Object.values(questionsMap).map(applyQuestionOverride);
}

export function getBundledKey(id: string): MedicalKey {
  const base = keysMap[id] ?? {
    correct: ["A"],
    explanation: "Réponse officielle validée.",
    note: null,
  };
  const ov = getKeyOverride(id);
  if (!ov) return base;
  return {
    correct: ov.correct !== undefined ? ov.correct : base.correct,
    explanation: ov.explanation !== undefined ? (ov.explanation ?? "") : base.explanation,
    note: ov.note !== undefined ? ov.note : base.note,
  };
}

export function evaluateQuestionAnswer(
  questionId: string,
  selected: string[],
): {
  correct: boolean;
  official: string[];
  explanation: string;
  note: string | null;
} {
  const key = getBundledKey(questionId);
  const expected = [...key.correct].sort();
  const actual = [...selected].sort();
  const isCorrect =
    expected.length === actual.length && expected.every((val, idx) => val === actual[idx]);

  return {
    correct: isCorrect,
    official: key.correct,
    explanation: key.explanation,
    note: key.note,
  };
}

export type StoredMistakeRecord = {
  questionId: string;
  wrongCount: number;
  firstWrongAt: string;
  lastWrongAt: string;
  correctedAt: string | null;
  lastSelected?: string[];
};

export function recordQuestionMistake(
  questionId: string,
  isCorrect: boolean,
  lastSelected?: string[],
) {
  if (typeof window === "undefined" || !questionId) return;

  // 1. Maintain doctorz_mistakes string[] for backward compatibility
  try {
    const raw = localStorage.getItem("doctorz_mistakes") || "[]";
    let mistakes: string[] = JSON.parse(raw);
    if (!Array.isArray(mistakes)) mistakes = [];
    if (!isCorrect) {
      if (!mistakes.includes(questionId)) mistakes.push(questionId);
    } else {
      mistakes = mistakes.filter((id) => id !== questionId);
    }
    localStorage.setItem("doctorz_mistakes", JSON.stringify(mistakes));
  } catch {
    // ignore
  }

  // 2. Maintain rich doctorz_mistakes_v2 map
  try {
    const rawV2 = localStorage.getItem("doctorz_mistakes_v2") || "{}";
    const map: Record<string, StoredMistakeRecord> = JSON.parse(rawV2);
    const now = new Date().toISOString();
    const existing = map[questionId];

    if (isCorrect) {
      if (existing) {
        existing.correctedAt = now;
      }
    } else {
      map[questionId] = {
        questionId,
        wrongCount: (existing?.wrongCount ?? 0) + 1,
        firstWrongAt: existing?.firstWrongAt ?? now,
        lastWrongAt: now,
        correctedAt: null,
        ...(lastSelected ? { lastSelected } : {}),
      };
    }
    localStorage.setItem("doctorz_mistakes_v2", JSON.stringify(map));
  } catch {
    // ignore
  }
}

export function removeQuestionMistake(questionId: string) {
  if (typeof window === "undefined" || !questionId) return;
  try {
    const raw = localStorage.getItem("doctorz_mistakes") || "[]";
    let mistakes: string[] = JSON.parse(raw);
    if (Array.isArray(mistakes)) {
      mistakes = mistakes.filter((id) => id !== questionId);
      localStorage.setItem("doctorz_mistakes", JSON.stringify(mistakes));
    }

    const rawV2 = localStorage.getItem("doctorz_mistakes_v2") || "{}";
    const map: Record<string, StoredMistakeRecord> = JSON.parse(rawV2);
    delete map[questionId];
    localStorage.setItem("doctorz_mistakes_v2", JSON.stringify(map));
  } catch {
    // ignore
  }
}

export function clearAllQuestionMistakes() {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem("doctorz_mistakes");
    localStorage.removeItem("doctorz_mistakes_v2");
  } catch {
    // ignore
  }
}

export function getStoredMistakeQuestions(): Question[] {
  if (typeof window === "undefined") return [];
  const ids = new Set<string>();

  try {
    const rawV2 = localStorage.getItem("doctorz_mistakes_v2") || "{}";
    const map: Record<string, StoredMistakeRecord> = JSON.parse(rawV2);
    Object.values(map).forEach((m) => {
      if (!m.correctedAt) ids.add(m.questionId);
    });
  } catch {
    // ignore
  }

  try {
    const raw = localStorage.getItem("doctorz_mistakes") || "[]";
    const list: string[] = JSON.parse(raw);
    if (Array.isArray(list)) {
      list.forEach((id) => ids.add(id));
    }
  } catch {
    // ignore
  }

  return Array.from(ids)
    .map((id) => getBundledQuestion(id))
    .filter((q): q is Question => Boolean(q));
}
