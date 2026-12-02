/**
 * Funnel milestones the server decides and stores in `user_milestones` (one row per user and key).
 * The browser that claims a row sends it to GA once; Postgres stays the source of truth.
 */
export const MILESTONE_NAMES = [
  'sign_up',
  'profile_completed',
  'first_artwork_uploaded',
  'first_portfolio_published',
  'first_collection_created',
  'subscription_started',
] as const;

export type MilestoneName = (typeof MILESTONE_NAMES)[number];

/** Unclaimed rows older than this are never sent to GA (the claim window). */
export const MILESTONE_CLAIM_WINDOW_DAYS = 7;

/** Separates a milestone's name from its scope in the stored key (`subscription_started:sub_123`). */
const KEY_SEPARATOR = ':';

/**
 * The stored key of a milestone: `name`, or `name:scope` for a scoped one.
 * `subscription_started` needs a scope (the Stripe sub id); the others must not have one.
 */
export const milestoneKey = (name: MilestoneName, scope?: string): string =>
  scope ? `${name}${KEY_SEPARATOR}${scope}` : name;

/** The milestone name behind a stored key (its part before `:`), or `null` for an unknown key. */
export const milestoneNameFromKey = (key: string): MilestoneName | null => {
  const name = key.split(KEY_SEPARATOR, 1)[0];
  return (MILESTONE_NAMES as readonly string[]).includes(name) ? (name as MilestoneName) : null;
};
