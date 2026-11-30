import "server-only";
import { createHmac } from "node:crypto";
import { serverEnv } from "@/env/server";
import type { UserAuth } from "@/modules/auth/auth.types";

/** 128 bits: unique enough per user, short enough for GA's 256-character User-ID limit. */
const USER_ID_LENGTH = 32;

/** Staff roles: their hits carry `traffic_type: 'internal'` (GA's internal-traffic filter). */
const INTERNAL_ROLES: ReadonlySet<string> = new Set(["ADMIN", "SUPPORT"]);

/**
 * The GA4 User-ID: `HMAC-SHA256(public_id, ANALYTICS_USER_ID_KEY)`, hex, truncated to 32 characters.
 * Pseudonymous on purpose: `public_id` itself is linkable (it appears in public storage keys), so it
 * never reaches GA raw. Fails closed: no key, session or `public_id` → `undefined` (no User-ID).
 *
 * Only ever computed from a valid session, so signed-out (edge-cached) HTML never carries one.
 */
export function getAnalyticsUserId(
  session: UserAuth | null,
): string | undefined {
  const key = serverEnv.ANALYTICS_USER_ID_KEY;
  if (!key || !session?.public_id) return undefined;
  return createHmac("sha256", key)
    .update(session.public_id)
    .digest("hex")
    .slice(0, USER_ID_LENGTH);
}

export function isInternalSession(session: UserAuth | null): boolean {
  return INTERNAL_ROLES.has(session?.role?.name ?? "");
}
