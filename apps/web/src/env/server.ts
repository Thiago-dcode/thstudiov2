import "server-only";

import { TURNSTILE_TEST_SITE_KEY } from "@repo/common-lib/constants/turnstile";

/**
 * Server-only env, read from the running process (container env in production).
 *
 * Every value is a getter, so it is read from `process.env` when it is used, never at import time
 * and never during `next build`. A required value that is missing throws in the request that needs
 * it. During the build phase, missing values read as empty so module-level code does not fail the
 * build. Nothing here is validated by a schema library.
 */

export interface ServerEnv {
  ENV: "PROD" | "DEV" | "LOCAL";
  ENCRYPTION_SECRET: string;
  APP_API_KEY: string;
  APP_TOKEN: string;
  APP_URL: string;
  API_V1_URL: string;
  SUPPORT_EMAIL: string;
  SUPPORT_USERNAME: string;
  REGISTRATION_IS_CLOSED: number;
  LEGAL_OWNER_NAME?: string;
  LEGAL_TAX_ID?: string;
  LEGAL_ADDRESS?: string;
  LEGAL_REGISTRY?: string;
  /** 1 = show the cookie banner under `next dev`. Never loads GA; ignored outside development. */
  CONSENT_PREVIEW: number;
  /** Cloudflare Turnstile site key (public). Read whenever set. See the getter. */
  TURNSTILE_SITE_KEY: string;
  /**
   * HMAC key for the GA4 User-ID (`lib/analytics/user-id.ts`). Unset = no User-ID is sent.
   * Production: 32 random bytes, hex (`openssl rand -hex 32`). Rotating it splits every user in GA.
   */
  ANALYTICS_USER_ID_KEY?: string;
  /**
   * 1 = log GA hits as `[analytics] …` in the browser console instead of sending them. Local only:
   * ignored on the canonical origin and whenever a GA id is in use (`isAnalyticsDebugEnabled`).
   */
  ANALYTICS_DEBUG: number;
}

const isBuildPhase = () => process.env.NEXT_PHASE === "phase-production-build";

/** A required value: trimmed, and an unset or blank one throws at runtime. */
function required(name: string): string {
  const value = process.env[name]?.trim();
  if (value) return value;
  if (isBuildPhase()) return "";
  throw new Error(`Missing server environment variable: ${name}`);
}

/** An optional value: unset or blank reads as undefined. */
function optional(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
}

/** A whole-number flag: unset, blank or not a whole number falls back to `fallback`. */
function integer(name: string, fallback: number): number {
  const value = Number.parseInt(process.env[name] ?? "", 10);
  return Number.isInteger(value) && value >= 0 ? value : fallback;
}

export const serverEnv: ServerEnv = {
  get ENV() {
    const env = required("NODE_ENV").toLowerCase();

    const prod = {
      prod: true,
      production: true,
      produccion: true,
    };
    if (Object.hasOwn(prod, env)) return "PROD";

    const local = {
      local: true,
    };

    if (Object.hasOwn(local, env)) return "LOCAL";

    const dev = {
      dev: true,
      development: true,
      develop: true,
      desarrollo: true,
    };
    if (Object.hasOwn(dev, env)) return "DEV";

    throw new Error(
      `Wrong NODE_ENV, expected: PROD, LOCAL or DEV, recieved: ${env}`,
    );
  },
  get ENCRYPTION_SECRET() {
    return required("ENCRYPTION_SECRET");
  },
  get APP_API_KEY() {
    return required("APP_API_KEY");
  },
  get APP_TOKEN() {
    return required("APP_TOKEN");
  },
  get APP_URL() {
    return required("APP_URL");
  },
  get API_V1_URL() {
    return required("API_V1_URL");
  },
  get SUPPORT_EMAIL() {
    return required("SUPPORT_EMAIL");
  },
  get SUPPORT_USERNAME() {
    return required("SUPPORT_USERNAME");
  },
  get REGISTRATION_IS_CLOSED() {
    return integer("REGISTRATION_IS_CLOSED", 0);
  },
  // Legal notice (LSSI art. 10, /legal/notice): optional so a missing value never breaks a request,
  // but production must set the first three. The page warns while they are unset.
  get LEGAL_OWNER_NAME() {
    return optional("LEGAL_OWNER_NAME");
  },
  get LEGAL_TAX_ID() {
    return optional("LEGAL_TAX_ID");
  },
  get LEGAL_ADDRESS() {
    return optional("LEGAL_ADDRESS");
  },
  get LEGAL_REGISTRY() {
    return optional("LEGAL_REGISTRY");
  },
  get CONSENT_PREVIEW() {
    return integer("CONSENT_PREVIEW", 0);
  },
  // Turnstile site key: public (it ends up in the widget), but read here at runtime and passed as
  // a prop, deliberately not a `NEXT_PUBLIC_*` build-time value, so no build arg is needed. Unset
  // outside production → Cloudflare's always-pass test key; unset in production throws (the deploy
  // preflight and the api boot check stop that from shipping).
  get TURNSTILE_SITE_KEY() {
    const name = "TURNSTILE_SITE_KEY";
    const value = optional(name);
    if (value) return value;
    if (process.env.NODE_ENV !== "production") return TURNSTILE_TEST_SITE_KEY;
    return required(name);
  },
  get ANALYTICS_USER_ID_KEY() {
    return optional("ANALYTICS_USER_ID_KEY");
  },
  get ANALYTICS_DEBUG() {
    return integer("ANALYTICS_DEBUG", 0);
  },
};

/** The same object as `serverEnv`, kept so existing `getServerEnv()` callers keep working. */
export function getServerEnv(): ServerEnv {
  return serverEnv;
}
