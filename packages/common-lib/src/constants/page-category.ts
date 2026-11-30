/** The `page_category` GA dimension: one per page view and event. */
export const PAGE_CATEGORIES = [
  'marketing',
  'auth',
  'onboarding',
  'app',
  'artist_page',
  'directory',
  'legal',
  'other',
] as const;

export type PageCategory = (typeof PAGE_CATEGORIES)[number];

/**
 * First path segment (after the locale) → category. Every key must be a reserved username, so a
 * category can never shadow an artist page (`/{username}`).
 */
export const PAGE_CATEGORY_BY_SEGMENT: Readonly<Record<string, PageCategory>> = Object.freeze({
  about: 'marketing',
  faqs: 'marketing',
  for: 'marketing',
  support: 'marketing',
  'wait-list': 'marketing',
  auth: 'auth',
  'get-started': 'onboarding',
  atelier: 'app',
  artists: 'directory',
  portfolios: 'directory',
  legal: 'legal',
});
