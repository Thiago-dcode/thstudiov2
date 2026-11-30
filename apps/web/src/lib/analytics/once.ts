/**
 * Once-per-tab dedupe for client events, keyed by event name plus an opaque entity id that is never
 * sent to GA (`artwork_uploaded:42`). A key is only marked once its event was actually sent (see
 * `trackOnce` in `track.ts`), so an event fired before consent or before gtag is ready can still go
 * out later. Survives re-renders, reloads and retries (sessionStorage).
 *
 * Browser-only. Blocked storage falls back to an in-memory set (this page lifetime); never throws.
 */
import { readStorage, writeStorage } from "@/lib/utils/browser-storage";

const PREFIX = "a11:ga-once:";
const seen = new Set<string>();

export const hasSentOnce = (key: string): boolean => {
  try {
    const storageKey = `${PREFIX}${key}`;
    return seen.has(storageKey) || readStorage("session", storageKey) === "1";
  } catch {
    return true;
  }
};

export const markSentOnce = (key: string) => {
  try {
    const storageKey = `${PREFIX}${key}`;
    seen.add(storageKey);
    writeStorage("session", storageKey, "1");
  } catch {
    // Dedupe is best effort.
  }
};
