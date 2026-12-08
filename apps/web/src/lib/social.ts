/**
 * A11STUDIO's own official social accounts. Single source of truth: rendered as
 * icon links in the footer and emitted as `Organization.sameAs` in JSON-LD.
 * Add/remove an entry here and both surfaces update.
 *
 * Every profile is named exactly `A11STUDIO` and links back to https://a11studio.com — the mutual
 * links are what let search engines treat them as the same entity (docs/brand-search).
 */
export const SOCIAL = {
  instagram: "https://www.instagram.com/a11studio_platform",
  linkedin: "https://www.linkedin.com/company/a11studio-platform",
  youtube: "https://www.youtube.com/@a11studio_platform",
  pinterest: "https://www.pinterest.com/a11studio",
} as const;

export type SocialKey = keyof typeof SOCIAL;
