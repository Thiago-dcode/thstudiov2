"use client";

import { usePathname } from "next/navigation";
import Script from "next/script";
import { useEffect, useRef, useState } from "react";
import { deleteCookies, readCookie } from "@/lib/consent/cookie";
import { useConsent } from "@/lib/providers/consent.provider";
import { setAnalyticsDebug } from "./debug";
import { ANALYTICS_FLASH_COOKIE, ANALYTICS_FLASH_LOGIN_GOOGLE } from "./events";
import { sendPageView, startGtag, stopGtag } from "./gtag";
import { MilestoneReporter } from "./milestone-reporter";
import { onAnalyticsOptOutChange, resolveAnalyticsOptOut } from "./opt-out";
import {
  announceAnalyticsReady,
  setAnalyticsContext,
  setUserProperties,
  trackEvent,
} from "./track";

type GoogleAnalyticsGateProps = {
  gaId?: string;
  /** Pseudonymous User-ID (HMAC of `public_id`, server-computed). Only with a session and a key. */
  userId?: string;
  signedIn: boolean;
  /** Staff session (ADMIN / SUPPORT): hits carry `traffic_type: 'internal'`. */
  internal: boolean;
  /** Local debug transport (`isAnalyticsDebugEnabled()`): hits are logged, never sent. */
  debug: boolean;
};

/** How often, and for how long after mount / grant / `onLoad`, to look for a running gtag.js. */
const GTAG_CHECK_INTERVAL_MS = 250;
const GTAG_CHECK_WINDOW_MS = 5_000;

/**
 * True once the real gtag.js has executed: it defines `window.google_tag_manager`. A load event
 * alone isn't proof, because some blockers answer the request with an empty stub that still fires
 * `onload`. A blocked or failed load never defines it, so the flag simply stays false.
 */
const isGtagScriptRunning = (): boolean =>
  typeof (window as unknown as Record<string, unknown>).google_tag_manager ===
  "object";

/**
 * The only place GA4 is mounted. gtag.js is requested only once the `analytics` category is granted;
 * rejecting (or never choosing) leaves no Google script, cookie or request on the page.
 *
 * Consent changes apply in place, never with a reload: the provider also re-reads the cookie when a
 * tab regains focus, and reloading that tab could kill an upload or an unsaved draft in progress.
 *
 * Identity follows the session the layout rendered with (login, logout, a forced logout, a session
 * swap), never a logout event: `user_id`, the `signed_in` user property and `traffic_type`.
 */
export const GoogleAnalyticsGate = ({
  gaId,
  userId,
  signedIn,
  internal,
  debug,
}: GoogleAnalyticsGateProps) => {
  const { ready, has } = useConsent();
  const pathname = usePathname();
  const [scriptRequested, setScriptRequested] = useState(false);
  // gtag.js really loaded and ran (see `isGtagScriptRunning`). Stays true for the page's lifetime:
  // withdrawing and re-granting consent reuses the same script.
  const [scriptLoaded, setScriptLoaded] = useState(false);
  /** Bumped by `<Script onLoad>`: restarts the running check below. */
  const [scriptLoadEvents, setScriptLoadEvents] = useState(0);
  // `null` until read on mount (browser-only); see `opt-out.ts`. An opted-out browser counts as
  // "not granted" whatever its cookie consent says.
  const [optedOut, setOptedOut] = useState<boolean | null>(null);
  const granted = optedOut === false && has("analytics");
  // Hits can go out in this commit: gtag is defined synchronously by `startGtag` (queued until
  // gtag.js loads), or the debug transport logs them.
  const canSend = granted && (!!gaId || debug);
  // A claim consumes milestones, so it waits until gtag.js has actually loaded and run: a blocked
  // script would leave the claimed events queued in `dataLayer` forever, lost to GA. A blocked browser
  // never claims, and its rows stay unclaimed in Postgres (they age out of the claim window).
  const transportReady = granted && ((!!gaId && scriptLoaded) || debug);

  const userIdSentRef = useRef(false);
  const internalSentRef = useRef(false);
  /** The OAuth login flash, read and deleted on mount, reported once the transport is ready. */
  const pendingLoginRef = useRef(false);

  useEffect(() => {
    setAnalyticsDebug(debug);
  }, [debug]);

  useEffect(() => {
    setOptedOut(resolveAnalyticsOptOut());
    return onAnalyticsOptOutChange(setOptedOut);
  }, []);

  useEffect(() => {
    const flash = readCookie(ANALYTICS_FLASH_COOKIE);
    if (flash === null) return;
    pendingLoginRef.current = flash === ANALYTICS_FLASH_LOGIN_GOOGLE;
    deleteCookies([ANALYTICS_FLASH_COOKIE]);
  }, []);

  // Must stay above the identity and page-view effects: on the first grant they all run in the same
  // commit, in order, and gtag must exist (and know the user) before the page view.
  useEffect(() => {
    // `ready` first: before the cookie is read `granted` is false, and that must not wipe `_ga`.
    if (!gaId || !ready || optedOut === null) return;
    if (granted) {
      startGtag(gaId);
      setScriptRequested(true);
    } else {
      stopGtag(gaId);
    }
  }, [gaId, ready, optedOut, granted]);

  // Confirms gtag.js is running. Checked right away (a remount after a locale switch finds the script
  // already running, and `onLoad` never fires twice for the same script), then re-checked for a short
  // while, because gtag.js can start after its load event (Tag Assistant / DebugView mode). `onLoad`
  // restarts the window, so a slow network still resolves. A blocked script never passes.
  useEffect(() => {
    if (!gaId || !scriptRequested || scriptLoaded) return;
    if (isGtagScriptRunning()) {
      setScriptLoaded(true);
      return;
    }
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      if (isGtagScriptRunning()) {
        window.clearInterval(timer);
        setScriptLoaded(true);
      } else if (Date.now() - startedAt > GTAG_CHECK_WINDOW_MS) {
        window.clearInterval(timer);
      }
    }, GTAG_CHECK_INTERVAL_MS);
    return () => window.clearInterval(timer);
    // `pathname`: a route change re-checks too (a Tag Assistant session paused past the window).
  }, [gaId, scriptRequested, scriptLoaded, scriptLoadEvents, pathname]);

  useEffect(() => {
    if (!canSend) return;
    if (userId) {
      setAnalyticsContext({ user_id: userId });
      userIdSentRef.current = true;
    } else if (userIdSentRef.current) {
      setAnalyticsContext({ user_id: null });
      userIdSentRef.current = false;
    }
    setUserProperties({ signed_in: signedIn ? "true" : "false" });
    if (internal) {
      setAnalyticsContext({ traffic_type: "internal" });
      internalSentRef.current = true;
    } else if (internalSentRef.current) {
      setAnalyticsContext({ traffic_type: undefined });
      internalSentRef.current = false;
    }
  }, [canSend, userId, signedIn, internal]);

  useEffect(() => {
    if (!canSend) return;
    sendPageView(pathname);
    // After the page view, so a retried event carries this page's context. Covers consent granted
    // after an event was dropped on the same page (`trackOnce` didn't consume its key).
    announceAnalyticsReady();
  }, [canSend, pathname]);

  useEffect(() => {
    if (!transportReady || !pendingLoginRef.current) return;
    pendingLoginRef.current = false;
    trackEvent("login", { method: "google" });
  }, [transportReady]);

  return (
    <>
      <MilestoneReporter enabled={signedIn && transportReady} />
      {gaId && scriptRequested ? (
        <Script
          id="gtag-js"
          src={`https://www.googletagmanager.com/gtag/js?id=${gaId}`}
          strategy="afterInteractive"
          onLoad={() => setScriptLoadEvents((n) => n + 1)}
        />
      ) : null}
    </>
  );
};
