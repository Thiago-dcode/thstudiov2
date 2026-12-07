import type {
  MilestoneBillingCycle,
  MilestoneMediaType,
  MilestoneParams,
} from "@repo/common-lib/types/user-milestone";

/**
 * Every GA4 event the app sends, and the exact params each one takes. `trackEvent` only accepts
 * names and shapes from this map, so a wrong param is a type error. Keep names and param names
 * stable: they are report dimensions, and the custom definitions in the GA4 property are
 * registered under these exact names (see `README.md`).
 *
 * NEVER a param named `source`, `medium`, `campaign`, `term`, `content`, `user_id` or `session_id`:
 * GA reads them as attribution or identity. Never personal data (email, username, name, raw ids).
 *
 * ADDING AN EVENT: add it here, call `trackEvent` where the API has confirmed the action, document
 * it in `README.md`, and register a custom definition in GA if a param must be a dimension.
 */

/** Where on an artist's pages a visitor was invited to create a portfolio (`artist_invite_clicked`). */
export type InvitePlacement =
  | "header"
  | "end_of_content"
  | "contact_success"
  | "footer";

/** Where on an artist's pages the contact dialog was opened from (`artist_contact_*`). */
export type ContactSurface =
  | "profile"
  | "header_menu"
  | "about"
  | "empty_state"
  | "service_list"
  | "service_detail"
  | "artist_footer";

export type AuthMethod = "email" | "google";
export type ShareMethod = "copy" | "native";
export type AiMetadataTrigger = "upload" | "single" | "bulk";

/**
 * Milestone events carry the server's timestamp: they can be claimed in a later session. A
 * param-less milestone (`Record<string, never>`) would turn `achieved_at` into `never` if
 * intersected, so it gets `achieved_at` alone.
 */
type Milestone<P> = (P extends Record<string, never> ? unknown : P) & {
  achieved_at: string;
};

export type AnalyticsEvents = {
  sign_up_started: { method: AuthMethod };
  sign_up: Milestone<MilestoneParams["sign_up"]>;
  login: { method: AuthMethod };
  profile_completed: Milestone<MilestoneParams["profile_completed"]>;
  artwork_uploaded: {
    media_type: MilestoneMediaType;
    ai_metadata_requested: boolean;
  };
  first_artwork_uploaded: Milestone<MilestoneParams["first_artwork_uploaded"]>;
  ai_metadata_generated: {
    media_type: MilestoneMediaType;
    trigger: AiMetadataTrigger;
  };
  portfolio_created: { artwork_count: number; is_published: boolean };
  portfolio_published: {
    artwork_count?: number;
    publish_source: "create" | "edit" | "toggle";
  };
  first_portfolio_published: Milestone<
    MilestoneParams["first_portfolio_published"]
  >;
  first_collection_created: Milestone<
    MilestoneParams["first_collection_created"]
  >;
  portfolio_link_copied: {
    surface: "share_kit" | "artist_page" | "gallery";
    method: ShareMethod;
    content_type: "profile" | "portfolio" | "badge" | "media";
  };
  share: {
    method: ShareMethod;
    content_type: "profile" | "portfolio" | "media";
  };
  pricing_viewed: { surface: "onboarding" | "settings"; current_plan: string };
  begin_checkout: {
    plan_id: string;
    billing_cycle: MilestoneBillingCycle;
    value: number;
    currency: "EUR";
    has_trial: boolean;
  };
  subscription_started: Milestone<MilestoneParams["subscription_started"]>;
  waitlist_opened: Record<string, never>;
  waitlist_joined: { already_exists: boolean };
  artist_invite_clicked: { surface: InvitePlacement };
  artist_contact_opened: { surface: ContactSurface };
  artist_contact_sent: { surface: ContactSurface };
};

export type AnalyticsEventName = keyof AnalyticsEvents;

/**
 * One-shot login flash: the OAuth callback (a server redirect, no client code) sets it for an
 * existing account, and the gate reads, deletes and reports it once. Value `login:google`.
 * Set only when the visitor already granted analytics consent. Shared by server and client, so
 * this module has no server-only import.
 */
export const ANALYTICS_FLASH_COOKIE = "a11_ae";
export const ANALYTICS_FLASH_LOGIN_GOOGLE = "login:google";
/** Seconds the flash lives: long enough for the redirect, never a lasting identifier. */
export const ANALYTICS_FLASH_MAX_AGE_S = 60;
