import type { QueryClient } from "@tanstack/react-query";
import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  serverTimestamp,
  setDoc,
} from "firebase/firestore";
import { auth, db, handleFirestoreError, logFirestoreError, OperationType } from "./firebase";
import { getClientAuthToken } from "./authToken";
import type { Option } from "./queries";

export interface QuestionOverride {
  stem?: string;
  case_text?: string | null;
  options?: Option[];
  needs_review?: boolean;
  review_reason?: string | null;
  updated_at?: string;
}

export interface KeyOverride {
  correct?: string[];
  explanation?: string | null;
  note?: string | null;
  updated_at?: string;
}

export interface OverridesStore {
  questions: Record<string, QuestionOverride>;
  keys: Record<string, KeyOverride>;
}

const STORAGE_KEY = "doctorz_question_overrides_v1";
const MOCK_DB_STORAGE_KEY = "zqcm_mock_db_v1";
const ALLOWED_LETTERS = new Set(["A", "B", "C", "D", "E"]);

const listeners = new Set<() => void>();
let memoryStore: OverridesStore | null = null;
let lastFirestoreSnapshotIds = new Set<string>();
let lastFirestoreDocs = new Map<
  string,
  { q?: QuestionOverride; k?: KeyOverride; updatedAt: string }
>();

function isBrowser(): boolean {
  return typeof window !== "undefined" && typeof localStorage !== "undefined";
}

function notifyListeners(): void {
  for (const fn of listeners) {
    try {
      fn();
    } catch {
      // ignore subscriber errors
    }
  }
}

export function subscribeOverridesChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getOverridesStore(): OverridesStore {
  if (!isBrowser()) return { questions: {}, keys: {} };
  if (memoryStore) return memoryStore;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      memoryStore = { questions: {}, keys: {} };
      return memoryStore;
    }
    const parsed = JSON.parse(raw) as Partial<OverridesStore>;
    memoryStore = {
      questions: parsed.questions ?? {},
      keys: parsed.keys ?? {},
    };
    return memoryStore;
  } catch {
    memoryStore = { questions: {}, keys: {} };
    return memoryStore;
  }
}

function syncToMockDbLocalStorage(store: OverridesStore): void {
  if (!isBrowser()) return;
  try {
    const raw = localStorage.getItem(MOCK_DB_STORAGE_KEY);
    if (!raw) return;
    const dbObj = JSON.parse(raw) as Record<string, unknown>;
    if (!dbObj || typeof dbObj !== "object") return;
    dbObj["question_overrides"] = store.questions;
    const keyOverridesForMock: Record<string, Record<string, unknown>> = {};
    for (const [qid, k] of Object.entries(store.keys)) {
      keyOverridesForMock[qid] = {
        question_id: qid,
        ...(k.correct ? { correct: k.correct } : {}),
        ...(k.explanation !== undefined ? { explanation: k.explanation } : {}),
        ...(k.note !== undefined ? { note: k.note } : {}),
      };
    }
    dbObj["key_overrides"] = keyOverridesForMock;
    localStorage.setItem(MOCK_DB_STORAGE_KEY, JSON.stringify(dbObj));
  } catch {
    // ignore storage errors
  }
}

function saveOverridesStore(store: OverridesStore): void {
  memoryStore = store;
  if (!isBrowser()) return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // ignore storage quota errors
  }
  syncToMockDbLocalStorage(store);
  notifyListeners();
}

export function getQuestionOverride(questionId: string): QuestionOverride | undefined {
  return getOverridesStore().questions[questionId];
}

export function getKeyOverride(questionId: string): KeyOverride | undefined {
  return getOverridesStore().keys[questionId];
}

function sanitizeQuestionPatch(patch?: QuestionOverride | null): QuestionOverride | null {
  if (!patch || typeof patch !== "object") return null;
  const out: QuestionOverride = {};
  if (typeof patch.stem === "string") {
    out.stem = patch.stem.slice(0, 5000);
  }
  if (patch.case_text !== undefined) {
    out.case_text = typeof patch.case_text === "string" ? patch.case_text.slice(0, 10000) : null;
  }
  if (Array.isArray(patch.options)) {
    out.options = patch.options.slice(0, 10).map((o, idx) => ({
      key: String(o.key || "ABCDE"[idx] || "A")
        .trim()
        .toUpperCase()
        .slice(0, 4),
      text: String(o.text ?? "").slice(0, 1500),
    }));
  }
  if (typeof patch.needs_review === "boolean") {
    out.needs_review = patch.needs_review;
  }
  if (patch.review_reason !== undefined) {
    out.review_reason =
      typeof patch.review_reason === "string" ? patch.review_reason.slice(0, 500) : null;
  }
  if (typeof patch.updated_at === "string") {
    out.updated_at = patch.updated_at.slice(0, 64);
  }
  return Object.keys(out).length > 0 ? out : null;
}

function sanitizeKeyPatch(patch?: KeyOverride | null): KeyOverride | null {
  if (!patch || typeof patch !== "object") return null;
  const out: KeyOverride = {};
  if (Array.isArray(patch.correct)) {
    const cleanCorrect = [
      ...new Set(
        patch.correct
          .map((c) => String(c).trim().toUpperCase())
          .filter((c) => ALLOWED_LETTERS.has(c)),
      ),
    ]
      .sort()
      .slice(0, 5);
    if (cleanCorrect.length > 0) {
      out.correct = cleanCorrect;
    }
  }
  if (patch.explanation !== undefined) {
    out.explanation =
      typeof patch.explanation === "string" ? patch.explanation.slice(0, 5000) : null;
  }
  if (patch.note !== undefined) {
    out.note = typeof patch.note === "string" ? patch.note.slice(0, 2000) : null;
  }
  if (typeof patch.updated_at === "string") {
    out.updated_at = patch.updated_at.slice(0, 64);
  }
  return Object.keys(out).length > 0 ? out : null;
}

export function saveManualQuestionCorrection(
  questionId: string,
  questionPatch: QuestionOverride,
  keyPatch: KeyOverride,
): void {
  const store = getOverridesStore();
  const now = new Date().toISOString();
  const nextQuestions = { ...store.questions };
  const nextKeys = { ...store.keys };

  if (Object.keys(questionPatch).length > 0) {
    nextQuestions[questionId] = {
      ...(nextQuestions[questionId] ?? {}),
      ...questionPatch,
      updated_at: now,
    };
  }
  if (Object.keys(keyPatch).length > 0) {
    nextKeys[questionId] = {
      ...(nextKeys[questionId] ?? {}),
      ...keyPatch,
      updated_at: now,
    };
  }
  saveOverridesStore({ questions: nextQuestions, keys: nextKeys });
}

export function clearManualQuestionCorrection(questionId: string): void {
  const store = getOverridesStore();
  const nextQuestions = { ...store.questions };
  const nextKeys = { ...store.keys };
  delete nextQuestions[questionId];
  delete nextKeys[questionId];
  saveOverridesStore({ questions: nextQuestions, keys: nextKeys });
}

export async function saveOverrideToFirestore(
  questionId: string,
  questionPatch: QuestionOverride,
  keyPatch: KeyOverride,
): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) {
    throw new Error("AUTH_REQUIRED");
  }
  const now = new Date().toISOString();
  const cleanQ = sanitizeQuestionPatch({ ...questionPatch, updated_at: now });
  const cleanK = sanitizeKeyPatch({ ...keyPatch, updated_at: now });

  const payload = {
    questionId,
    question: cleanQ,
    key: cleanK,
    updatedAt: serverTimestamp(),
    updated_at: now,
    updatedBy: uid,
  };

  try {
    await setDoc(doc(db, "question_overrides", questionId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `question_overrides/${questionId}`);
  }

  saveManualQuestionCorrection(questionId, cleanQ ?? {}, cleanK ?? {});
  void syncSaveCorrectionToServer(questionId, cleanQ ?? {}, cleanK ?? {});
}

export async function deleteOverrideFromFirestore(questionId: string): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) {
    throw new Error("AUTH_REQUIRED");
  }
  try {
    await deleteDoc(doc(db, "question_overrides", questionId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `question_overrides/${questionId}`);
  }
  clearManualQuestionCorrection(questionId);
  void syncDeleteCorrectionToServer(questionId);
}

function collectLegacyMockDbOverrides(): OverridesStore {
  if (!isBrowser()) return { questions: {}, keys: {} };
  try {
    const raw = localStorage.getItem(MOCK_DB_STORAGE_KEY);
    if (!raw) return { questions: {}, keys: {} };
    const dbObj = JSON.parse(raw) as {
      question_overrides?: Record<string, QuestionOverride>;
      key_overrides?: Record<string, KeyOverride>;
    };
    return {
      questions: dbObj.question_overrides ?? {},
      keys: dbObj.key_overrides ?? {},
    };
  } catch {
    return { questions: {}, keys: {} };
  }
}

export async function syncOverridesFromServer(force = false): Promise<OverridesStore> {
  if (!isBrowser()) return { questions: {}, keys: {} };
  if (!force && lastFirestoreSnapshotIds.size > 0) return getOverridesStore();
  try {
    const res = await fetch("/api/question-overrides", { cache: "no-store" });
    if (!res.ok) return getOverridesStore();
    const remote = (await res.json()) as Partial<OverridesStore>;
    const local = getOverridesStore();
    const merged: OverridesStore = {
      questions: { ...local.questions },
      keys: { ...local.keys },
    };

    let changed = false;
    for (const [qid, rq] of Object.entries(remote.questions ?? {})) {
      const lq = merged.questions[qid];
      if (!lq || (rq.updated_at && (!lq.updated_at || rq.updated_at > lq.updated_at))) {
        merged.questions[qid] = rq;
        changed = true;
      }
    }
    for (const [qid, rk] of Object.entries(remote.keys ?? {})) {
      const lk = merged.keys[qid];
      if (!lk || (rk.updated_at && (!lk.updated_at || rk.updated_at > lk.updated_at))) {
        merged.keys[qid] = rk;
        changed = true;
      }
    }
    if (changed) {
      saveOverridesStore(merged);
    }
    return merged;
  } catch {
    return getOverridesStore();
  }
}

export async function forceSyncCreatorLegacyOverrides(): Promise<number> {
  const uid = auth.currentUser?.uid;
  if (!uid) return 0;

  // Gather candidate overrides from browser localStorage, legacy mockClient DB, and server API
  const localStore = getOverridesStore();
  const mockStore = collectLegacyMockDbOverrides();
  let serverStore: OverridesStore = { questions: {}, keys: {} };
  try {
    const res = await fetch("/api/question-overrides", { cache: "no-store" });
    if (res.ok) {
      const parsed = (await res.json()) as Partial<OverridesStore>;
      serverStore = {
        questions: parsed.questions ?? {},
        keys: parsed.keys ?? {},
      };
    }
  } catch {
    // ignore
  }

  const allQids = new Set([
    ...Object.keys(localStore.questions),
    ...Object.keys(localStore.keys),
    ...Object.keys(mockStore.questions),
    ...Object.keys(mockStore.keys),
    ...Object.keys(serverStore.questions),
    ...Object.keys(serverStore.keys),
  ]);

  let migratedCount = 0;

  for (const qid of allQids) {
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(qid)) continue;

    const qCandidate =
      serverStore.questions[qid] ?? localStore.questions[qid] ?? mockStore.questions[qid] ?? null;
    const kCandidate = serverStore.keys[qid] ?? localStore.keys[qid] ?? mockStore.keys[qid] ?? null;

    const cleanQ = sanitizeQuestionPatch(qCandidate);
    const cleanK = sanitizeKeyPatch(kCandidate);
    if (!cleanQ && !cleanK) continue;

    const fsEntry = lastFirestoreDocs.get(qid);
    const candidateUpdated = cleanK?.updated_at || cleanQ?.updated_at || "";

    const needsUpload =
      !fsEntry ||
      (candidateUpdated && fsEntry.updatedAt && candidateUpdated > fsEntry.updatedAt) ||
      (!fsEntry.k && !!cleanK) ||
      (!fsEntry.q && !!cleanQ);

    if (!needsUpload) continue;

    try {
      const now = candidateUpdated || new Date().toISOString();
      await setDoc(doc(db, "question_overrides", qid), {
        questionId: qid,
        question: cleanQ ? { ...cleanQ, updated_at: now } : null,
        key: cleanK ? { ...cleanK, updated_at: now } : null,
        updatedAt: serverTimestamp(),
        updated_at: now,
        updatedBy: uid,
      });
      migratedCount++;
    } catch (error) {
      logFirestoreError(error, OperationType.WRITE, `question_overrides/${qid}`);
    }
  }

  return migratedCount;
}

export function startRealtimeOverridesSync(opts: {
  isCreator: boolean;
  queryClient?: QueryClient;
  onLegacyMigrated?: (count: number) => void;
}): () => void {
  const user = auth.currentUser;
  if (!user) return () => {};

  let migrationChecked = false;

  const unsubscribe = onSnapshot(
    collection(db, "question_overrides"),
    (snapshot) => {
      const fsQuestions: Record<string, QuestionOverride> = {};
      const fsKeys: Record<string, KeyOverride> = {};
      const nextIds = new Set<string>();
      const nextDocs = new Map<
        string,
        { q?: QuestionOverride; k?: KeyOverride; updatedAt: string }
      >();

      snapshot.forEach((docSnap) => {
        const data = docSnap.data() as {
          questionId?: unknown;
          question?: QuestionOverride | null;
          key?: KeyOverride | null;
          updated_at?: unknown;
        };
        const qid =
          typeof data.questionId === "string" && data.questionId ? data.questionId : docSnap.id;
        nextIds.add(qid);
        const updatedAt = typeof data.updated_at === "string" ? data.updated_at : "";

        const cleanQ = sanitizeQuestionPatch(data.question);
        const cleanK = sanitizeKeyPatch(data.key);

        if (cleanQ) {
          fsQuestions[qid] = {
            ...cleanQ,
            ...(updatedAt && !cleanQ.updated_at ? { updated_at: updatedAt } : {}),
          };
        }
        if (cleanK) {
          fsKeys[qid] = {
            ...cleanK,
            ...(updatedAt && !cleanK.updated_at ? { updated_at: updatedAt } : {}),
          };
        }

        nextDocs.set(qid, {
          ...(cleanQ ? { q: cleanQ } : {}),
          ...(cleanK ? { k: cleanK } : {}),
          updatedAt,
        });
      });

      const prevStore = getOverridesStore();
      const mergedQuestions: Record<string, QuestionOverride> = {};
      const mergedKeys: Record<string, KeyOverride> = {};

      // Preserve any local creator edits that have not been migrated yet
      if (opts.isCreator) {
        for (const [qid, qOv] of Object.entries(prevStore.questions)) {
          if (!lastFirestoreSnapshotIds.has(qid) || nextIds.has(qid)) {
            mergedQuestions[qid] = qOv;
          }
        }
        for (const [qid, kOv] of Object.entries(prevStore.keys)) {
          if (!lastFirestoreSnapshotIds.has(qid) || nextIds.has(qid)) {
            mergedKeys[qid] = kOv;
          }
        }
      }

      // Firestore overrides are authoritative across all contestants
      for (const [qid, qOv] of Object.entries(fsQuestions)) {
        mergedQuestions[qid] = qOv;
      }
      for (const [qid, kOv] of Object.entries(fsKeys)) {
        mergedKeys[qid] = kOv;
      }

      lastFirestoreSnapshotIds = nextIds;
      lastFirestoreDocs = nextDocs;
      saveOverridesStore({ questions: mergedQuestions, keys: mergedKeys });

      if (opts.queryClient) {
        void opts.queryClient.invalidateQueries({ queryKey: ["course"] });
        void opts.queryClient.invalidateQueries({ queryKey: ["play"] });
        void opts.queryClient.invalidateQueries({ queryKey: ["review"] });
        void opts.queryClient.invalidateQueries({ queryKey: ["results"] });
        void opts.queryClient.invalidateQueries({ queryKey: ["my-mistakes"] });
        void opts.queryClient.invalidateQueries({ queryKey: ["flagged-questions"] });
        void opts.queryClient.invalidateQueries({ queryKey: ["creator-remote-questions"] });
      }

      if (opts.isCreator && !migrationChecked) {
        migrationChecked = true;
        void forceSyncCreatorLegacyOverrides().then((count) => {
          if (count > 0 && opts.onLegacyMigrated) {
            opts.onLegacyMigrated(count);
          }
        });
      }
    },
    (error) => {
      logFirestoreError(error, OperationType.LIST, "question_overrides");
    },
  );

  return unsubscribe;
}

export async function syncSaveCorrectionToServer(
  questionId: string,
  questionPatch: QuestionOverride,
  keyPatch: KeyOverride,
): Promise<boolean> {
  try {
    const token = await getClientAuthToken();
    if (!token) return false;
    const res = await fetch("/api/question-overrides", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        questionId,
        question: questionPatch,
        key: keyPatch,
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function syncDeleteCorrectionToServer(questionId: string): Promise<boolean> {
  try {
    const token = await getClientAuthToken();
    if (!token) return false;
    const res = await fetch(
      `/api/question-overrides?questionId=${encodeURIComponent(questionId)}`,
      {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${token}`,
        },
      },
    );
    return res.ok;
  } catch {
    return false;
  }
}
