/**
 * The only place an official journal path is built. Locale-agnostic (the i18n `Link` and
 * `buildStaticPageMetadata` add the prefix); each segment is URL-encoded.
 */

/** `/journals`, or `/journals/<category>` for a category list. */
export function officialJournalsPath(category?: string | null): string {
  return category ? `/journals/${encodeURIComponent(category)}` : "/journals";
}

/** `/journals/<category>/<slug>`: an official entry as seen through a category. */
export function officialJournalPath(category: string, slug: string): string {
  return `${officialJournalsPath(category)}/${encodeURIComponent(slug)}`;
}

/**
 * The category slug an entry's canonical URL lives under, or `null` when it has none (no public
 * URL). Tolerates the field being absent, as on a stale cached payload.
 */
export function primaryCategory(journal: {
  primary_category_slug?: string | null;
}): string | null {
  return journal.primary_category_slug ?? null;
}

/** The entry's canonical path, or `null` when it has no primary category. */
export function primaryJournalPath(journal: {
  slug: string;
  primary_category_slug?: string | null;
}): string | null {
  const category = primaryCategory(journal);
  return category ? officialJournalPath(category, journal.slug) : null;
}
