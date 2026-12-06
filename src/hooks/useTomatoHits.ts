import { useEffect, useRef, useState } from "react";
import { collection, onSnapshot, orderBy, query, limit } from "firebase/firestore";
import { toast } from "sonner";
import { auth, db, logFirestoreError, OperationType } from "@/lib/firebase";
import { getRemainingHoursFromTimestamp, TOMATO_DURATION_MS } from "@/lib/game";
import { isGoogleAuthUser } from "@/lib/studentService";
import { play } from "@/lib/sound";

export type StudentTomatoState = {
  count: number;
  isHit: boolean;
  hoursLeft: number;
  expiresAtMs: number;
  latestThrowerName?: string;
};

export type TomatoHitDoc = {
  id: string;
  fromUid: string;
  fromName: string;
  toUid: string;
  toName: string;
  createdAtMs: number;
  expiresAtMs: number;
};

// Module-level deduplication so mounting useTomatoHits in AppShell + Leaderboard never fires duplicate toasts
const notifiedHitIds = new Set<string>();
const animatedHitIds = new Set<string>();

function seenStorageKey(uid: string): string {
  return `doctorz_seen_tomato_hits_${uid}`;
}

function getStoredSeenHitIds(uid: string): Set<string> {
  if (typeof window === "undefined" || typeof localStorage === "undefined") return new Set();
  try {
    const raw = localStorage.getItem(seenStorageKey(uid));
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((x): x is string => typeof x === "string"));
  } catch {
    return new Set();
  }
}

function markHitSeenInStorage(uid: string, hitIds: string[]): void {
  if (typeof window === "undefined" || typeof localStorage === "undefined" || !hitIds.length) {
    return;
  }
  try {
    const existing = [...getStoredSeenHitIds(uid)];
    const merged = [...new Set([...existing, ...hitIds])].slice(-200);
    localStorage.setItem(seenStorageKey(uid), JSON.stringify(merged));
  } catch {
    // ignore storage quota errors
  }
}

export function useTomatoHits(myUid?: string | null) {
  const [hits, setHits] = useState<TomatoHitDoc[]>([]);
  const [flyingTargetUid, setFlyingTargetUid] = useState<string | null>(null);
  const initialLoadDone = useRef(false);
  const seenIds = useRef<Set<string>>(new Set());

  useEffect(() => {
    const user = auth.currentUser;
    if (!user || !isGoogleAuthUser(user)) return;

    const q = query(collection(db, "tomato_hits"), orderBy("createdAt", "desc"), limit(300));
    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const nowMs = Date.now();
        const list: TomatoHitDoc[] = [];
        snapshot.forEach((docSnap) => {
          const data = docSnap.data() as {
            createdAt?: { toMillis?: () => number };
            expiresAt?: { toMillis?: () => number };
            fromUid?: unknown;
            fromName?: unknown;
            toUid?: unknown;
            toName?: unknown;
          };
          const createdAtMs =
            typeof data.createdAt?.toMillis === "function" ? data.createdAt.toMillis() : nowMs;
          const expiresAtMs =
            typeof data.expiresAt?.toMillis === "function"
              ? data.expiresAt.toMillis()
              : createdAtMs + TOMATO_DURATION_MS;

          list.push({
            id: docSnap.id,
            fromUid: String(data.fromUid || ""),
            fromName: String(data.fromName || "طالب"),
            toUid: String(data.toUid || ""),
            toName: String(data.toName || "طالب"),
            createdAtMs,
            expiresAtMs,
          });
        });

        if (initialLoadDone.current) {
          for (const change of snapshot.docChanges()) {
            if (change.type === "added" && !seenIds.current.has(change.doc.id)) {
              const d = change.doc.data() as {
                toUid?: unknown;
                fromName?: unknown;
                createdAt?: { toMillis?: () => number };
                expiresAt?: { toMillis?: () => number };
              };
              const toUid = String(d.toUid || "");
              const fromName = String(d.fromName || "أحد زملائك");
              const createdAtMs =
                typeof d.createdAt?.toMillis === "function" ? d.createdAt.toMillis() : nowMs;
              const isFresh = nowMs - createdAtMs < 30000;

              if (toUid && isFresh) {
                if (!animatedHitIds.has(change.doc.id)) {
                  animatedHitIds.add(change.doc.id);
                  setFlyingTargetUid(toUid);
                  play("hit");
                  setTimeout(() => {
                    setFlyingTargetUid((curr) => (curr === toUid ? null : curr));
                  }, 1200);
                }

                if (myUid && toUid === myUid && !notifiedHitIds.has(change.doc.id)) {
                  notifiedHitIds.add(change.doc.id);
                  markHitSeenInStorage(myUid, [change.doc.id]);
                  toast.warning(`🍅 قام ${fromName} برمي طماطم عليك الآن!`, {
                    duration: 7000,
                  });
                }
              }
            }
          }
        } else if (myUid) {
          // On initial load, notify about unseen active hits received while offline / on another page
          const storedSeen = getStoredSeenHitIds(myUid);
          const unseenActiveMine = list.filter(
            (h) =>
              h.toUid === myUid &&
              h.expiresAtMs > nowMs &&
              !storedSeen.has(h.id) &&
              !notifiedHitIds.has(h.id),
          );

          if (unseenActiveMine.length > 0) {
            const latest = unseenActiveMine[0]!;
            const hoursLeft = getRemainingHoursFromTimestamp(latest.expiresAtMs);
            for (const h of unseenActiveMine) {
              notifiedHitIds.add(h.id);
            }
            markHitSeenInStorage(
              myUid,
              unseenActiveMine.map((h) => h.id),
            );
            play("hit");
            toast.warning(
              unseenActiveMine.length > 1
                ? `🍅 ضربك ${latest.fromName} و${unseenActiveMine.length - 1} آخرين بطماطم! (متبقي ${hoursLeft}س)`
                : `🍅 قام ${latest.fromName} برمي طماطم عليك! (متبقي ${hoursLeft}س)`,
              { duration: 7000 },
            );
          }
        }

        snapshot.forEach((docSnap) => seenIds.current.add(docSnap.id));
        initialLoadDone.current = true;
        setHits(list);
      },
      (error) => {
        logFirestoreError(error, OperationType.LIST, "tomato_hits");
      },
    );

    return () => unsubscribe();
  }, [myUid]);

  const now = Date.now();
  const statsByUid: Record<string, StudentTomatoState> = {};

  for (const h of hits) {
    if (!h.toUid) continue;
    const prev = statsByUid[h.toUid] || {
      count: 0,
      isHit: false,
      hoursLeft: 0,
      expiresAtMs: 0,
    };
    const nextCount = prev.count + 1;
    const maxExpires = Math.max(prev.expiresAtMs, h.expiresAtMs);
    const active = maxExpires > now;
    const hoursLeft = active ? getRemainingHoursFromTimestamp(maxExpires) : 0;

    statsByUid[h.toUid] = {
      count: nextCount,
      isHit: active,
      hoursLeft,
      expiresAtMs: maxExpires,
      latestThrowerName: prev.latestThrowerName || h.fromName,
    };
  }

  return {
    hits,
    statsByUid,
    flyingTargetUid,
    myTomatoState: myUid ? statsByUid[myUid] : undefined,
  };
}
