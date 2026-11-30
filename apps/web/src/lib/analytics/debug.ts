/**
 * The local debug transport's switch. The gate sets it from the server's `isAnalyticsDebugEnabled()`
 * (never on the canonical origin, never with a GA id), and `track.ts` reads it: with no `window.gtag`
 * and debug on, hits are logged as `[analytics] …` instead of sent.
 *
 * Browser-only (a module flag, one per page lifetime).
 */
let debugEnabled = false;

export const setAnalyticsDebug = (enabled: boolean) => {
  debugEnabled = enabled;
};

export const isAnalyticsDebug = (): boolean => debugEnabled;
