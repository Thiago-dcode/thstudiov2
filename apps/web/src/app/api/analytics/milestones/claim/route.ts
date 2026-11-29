import type { ClaimMilestonesResponse } from "@repo/common-lib/types/user-milestone";
import { NextResponse } from "next/server";
import { serverEnv } from "@/env/server";
import { errorName, webLogger, withLogTrace } from "@/lib/logging/logger";
import analyticsService from "@/modules/analytics/analytics.service";
import { userSession } from "@/modules/auth/server-actions/user-session.action";

/** Never cached: every call consumes rows. */
export const dynamic = "force-dynamic";

const LOG_FIELDS = { operation: "milestone-claim" };

/** The line's `request`: the route pattern, never the requested URL. */
const CLAIM_LOG_CONTEXT = {
  kind: "route",
  method: "POST",
  route: "/api/analytics/milestones/claim",
} as const;

const NO_MILESTONES: ClaimMilestonesResponse = { milestones: [] };

const json = (body: ClaimMilestonesResponse) =>
  NextResponse.json(body, { headers: { "Cache-Control": "no-store" } });

/** A cross-site page must not be able to make a signed-in visitor's browser consume their claims. */
const isCrossOrigin = (request: Request) => {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try {
    return origin !== new URL(serverEnv.APP_URL).origin;
  } catch {
    return true;
  }
};

/**
 * The browser's claim of its server-recorded milestones (`MilestoneReporter`). A Route Handler, not
 * a server action, so it returns JSON only and never a re-rendered RSC tree; nothing here
 * revalidates. Signed out or an api failure answer an empty list: the rows stay unclaimed and the
 * next trigger retries. A success is logged by the api (`Milestones claimed`), not here.
 *
 * Never logged: the token, cookies, email or the milestones' params.
 */
export async function POST(request: Request) {
  return withLogTrace(async () => {
    if (isCrossOrigin(request)) {
      webLogger.warn("Milestone claim rejected", {
        reason: "cross-origin",
        ...LOG_FIELDS,
        status_code: 403,
      });
      return NextResponse.json(null, { status: 403 });
    }

    let step = "session";
    try {
      const session = await userSession();
      if (!session) return json(NO_MILESTONES);

      step = "api-claim";
      const result = await analyticsService.claimMilestones();
      if (result.error) {
        // 4xx: the session's case (expired token…). 5xx or 0 (network): the api failed.
        const status = result.error.status_code;
        const level = status >= 400 && status < 500 ? "warn" : "error";
        webLogger[level]("Milestone claim failed", {
          user_id: session.id,
          step,
          ...LOG_FIELDS,
          status_code: status,
        });
        return json(NO_MILESTONES);
      }
      return json({ milestones: result.data?.milestones ?? [] });
    } catch (error) {
      webLogger.error("Milestone claim failed", {
        step,
        error_name: errorName(error),
        ...LOG_FIELDS,
      });
      return json(NO_MILESTONES);
    }
  }, CLAIM_LOG_CONTEXT);
}
