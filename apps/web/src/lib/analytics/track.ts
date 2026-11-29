import { hasConsent } from "@/lib/consent/consent";
import { isAnalyticsDebug } from "./debug";
import type { AnalyticsEventName, AnalyticsEvents } from "./events";
import { hasSentOnce, markSentOnce } from "./once";

/**
 * The one way out to GA. Order: no `window` or no analytics consent → nothing; gtag running on this
 * page → gtag; else the local debug transport → one `[analytics]` console line. Returns whether the
 * hit went out. Never throws: a blocked script, a throwing gtag or blocked storage must never break
 * the action that fired it.
 */
const send = (args: unknown[]): boolean => {
  try {
    if (typeof window === "undefined") return false;
    if (!hasConsent("analytics")) return false;
    if (window.gtag) {
      window.gtag(...args);
      return true;
    }
    if (isAnalyticsDebug()) {
      console.info("[analytics]", ...args);
      return true;
    }
    return false;
  } catch {
    // Analytics is best effort.
    return false;
  }
};

/** Optional only for events whose params are all optional (`waitlist_opened`, …). */
type EventParamsArg<K extends AnalyticsEventName> =
  Record<string, never> extends AnalyticsEvents[K]
    ? [params?: AnalyticsEvents[K]]
    : [params: AnalyticsEvents[K]];

/**
 * Sends a GA4 event, but ONLY when gtag is running on this page (production origin with a measurement
 * ID, see `GoogleAnalyticsGate`) and the visitor has accepted analytics cookies. Otherwise it does
 * nothing (or logs, in local debug mode) and returns `false`. Names and params come from
 * `AnalyticsEvents`; never pass personal data (email, username, ids). Fire it only once the API has
 * confirmed the action. Browser-only: safe to call from any client handler.
 */
export const trackEvent = <K extends AnalyticsEventName>(
  name: K,
  ...[params]: EventParamsArg<K>
): boolean => send(["event", name, params ?? {}]);

/**
 * `trackEvent` at most once per `key` in this tab session. The key is only consumed when the event
 * actually went out, so a call made before consent or before gtag is ready can be retried (see
 * `onAnalyticsReady`). Returns whether it was sent now.
 */
export const trackOnce = <K extends AnalyticsEventName>(
  key: string,
  name: K,
  ...params: EventParamsArg<K>
): boolean => {
  if (hasSentOnce(key)) return false;
  const sent = trackEvent(name, ...params);
  if (sent) markSentOnce(key);
  return sent;
};

/** The manual `page_view` (see `sendPageView`); not in the event map because only gtag.ts sends it. */
export const trackPageView = (page: Record<string, string>) =>
  send(["event", "page_view", page]);

/** `gtag('set', fields)`: fields every later hit on this page carries (`user_id`, `traffic_type`…). */
export const setAnalyticsContext = (fields: Record<string, unknown>) =>
  send(["set", fields]);

/** `gtag('set', 'user_properties', props)`: user-scoped dimensions (`signed_in`). */
export const setUserProperties = (props: Record<string, string>) =>
  send(["set", "user_properties", props]);

const READY_EVENT = "a11:analytics-ready";

/**
 * The gate announces that hits can go out now (consent granted, gtag started or debug on, identity
 * and page view set). Components whose event was dropped earlier on the same page retry on it.
 */
export const announceAnalyticsReady = () => {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(READY_EVENT));
};

/** Returns the unsubscribe. */
export const onAnalyticsReady = (listener: () => void): (() => void) => {
  window.addEventListener(READY_EVENT, listener);
  return () => window.removeEventListener(READY_EVENT, listener);
};
