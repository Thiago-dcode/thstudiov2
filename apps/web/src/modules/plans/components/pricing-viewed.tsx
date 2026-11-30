"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";
import type { AnalyticsEvents } from "@/lib/analytics/events";
import { onAnalyticsReady, trackOnce } from "@/lib/analytics/track";

/**
 * Reports `pricing_viewed` once per pathname per tab session. Renders nothing. Tried on mount and
 * again whenever the gate says hits can go out, so granting consent on this page still counts the
 * view (the dedupe key is only consumed by a send).
 */
export const PricingViewed = ({
  surface,
  currentPlan,
}: {
  surface: AnalyticsEvents["pricing_viewed"]["surface"];
  /** The plan's `unique_identifier`, or `none`. */
  currentPlan: string;
}) => {
  const pathname = usePathname();

  useEffect(() => {
    const attempt = () =>
      trackOnce(`pricing_viewed:${pathname}`, "pricing_viewed", {
        surface,
        current_plan: currentPlan,
      });
    // Deferred: this effect runs before the gate's (it sits later in the tree), so on a soft
    // navigation the gate's page view, which sets this page's `page_location` and `page_category`,
    // must go first.
    const timer = window.setTimeout(attempt, 0);
    const unsubscribe = onAnalyticsReady(attempt);
    return () => {
      window.clearTimeout(timer);
      unsubscribe();
    };
  }, [pathname, surface, currentPlan]);

  return null;
};
