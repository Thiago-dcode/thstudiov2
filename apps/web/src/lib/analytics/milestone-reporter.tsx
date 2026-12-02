"use client";

import type {
  ClaimedMilestone,
  ClaimMilestonesResponse,
} from "@repo/common-lib/types/user-milestone";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef } from "react";
import { onMilestoneClaimRequest } from "./milestones";
import { trackEvent } from "./track";

const CLAIM_URL = "/api/analytics/milestones/claim";
/** Route changes claim at most this often; explicit requests (`requestMilestoneClaim`) always do. */
const NAVIGATION_THROTTLE_MS = 30_000;

/**
 * One claimed milestone → its GA event, with the server timestamp. A switch on `name` narrows each
 * case to its own params, so every pairing is type-checked against `AnalyticsEvents`. An unknown
 * name (a newer api than this bundle) is skipped.
 */
const sendMilestone = (milestone: ClaimedMilestone) => {
  const { achieved_at } = milestone;
  switch (milestone.name) {
    case "sign_up":
      return trackEvent("sign_up", { ...milestone.params, achieved_at });
    case "profile_completed":
      return trackEvent("profile_completed", { achieved_at });
    case "first_artwork_uploaded":
      return trackEvent("first_artwork_uploaded", {
        ...milestone.params,
        achieved_at,
      });
    case "first_portfolio_published":
      return trackEvent("first_portfolio_published", {
        ...milestone.params,
        achieved_at,
      });
    case "first_collection_created":
      return trackEvent("first_collection_created", {
        ...milestone.params,
        achieved_at,
      });
    case "subscription_started":
      return trackEvent("subscription_started", {
        ...milestone.params,
        achieved_at,
      });
  }
};

/**
 * Claims the server-recorded funnel milestones (`user_milestones`) and sends each to GA. The claim
 * marks the rows as sent, so a milestone fires in exactly one tab, once, however many tabs, reloads
 * or devices there are.
 *
 * `enabled` (signed in + analytics consent + a working transport: gtag.js loaded and running, or the
 * debug transport) is the whole gate: without it no request is made and the rows stay unclaimed in
 * Postgres. Claimed rows are never offered again, so claiming while gtag.js is blocked would lose
 * them. Claims on mount, on route change (throttled) and
 * on `requestMilestoneClaim()` (coalesced: one request in flight, one more queued at most).
 *
 * A Route Handler, never a server action: an action called on mount can come back with a
 * revalidated RSC tree and re-render the page.
 */
export const MilestoneReporter = ({ enabled }: { enabled: boolean }) => {
  const pathname = usePathname();
  const inFlightRef = useRef(false);
  const queuedRef = useRef(false);
  const lastClaimRef = useRef(0);
  const enabledRef = useRef(enabled);

  // First effect: the claim effects below read the current value in the same commit.
  useEffect(() => {
    enabledRef.current = enabled;
  }, [enabled]);

  const claim = useCallback(async () => {
    if (!enabledRef.current) return;
    if (inFlightRef.current) {
      queuedRef.current = true;
      return;
    }
    inFlightRef.current = true;
    lastClaimRef.current = Date.now();
    try {
      const response = await fetch(CLAIM_URL, {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!response.ok) return;
      const { milestones } = (await response.json()) as ClaimMilestonesResponse;
      // Consent can be withdrawn while the request runs: `trackEvent` re-checks it per event.
      for (const milestone of milestones ?? []) sendMilestone(milestone);
    } catch {
      // Network or parse failure: the rows stay unclaimed and the next trigger retries.
    } finally {
      inFlightRef.current = false;
      if (queuedRef.current) {
        queuedRef.current = false;
        void claim();
      }
    }
  }, []);

  // Mount, enabling (consent granted, signed in) and route changes, throttled.
  useEffect(() => {
    if (!enabled) return;
    if (Date.now() - lastClaimRef.current < NAVIGATION_THROTTLE_MS) return;
    void claim();
  }, [enabled, pathname, claim]);

  useEffect(() => {
    if (!enabled) return;
    return onMilestoneClaimRequest(() => void claim());
  }, [enabled, claim]);

  return null;
};
