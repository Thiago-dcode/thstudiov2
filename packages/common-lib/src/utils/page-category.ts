import { PAGE_CATEGORY_BY_SEGMENT, PageCategory } from '../constants/page-category';
import { isArtistRouteSegment } from './username';

/**
 * The `page_category` of a pathname. Pure: strips one leading locale segment (case-insensitive),
 * maps the root to `marketing`, then a known first segment, then a username-shaped, non-reserved
 * segment to `artist_page`, and anything else to `other`.
 */
export const classifyPageCategory = (pathname: string, locales: readonly string[]): PageCategory => {
  const segments = pathname.split(/[?#]/, 1)[0].split('/').filter(Boolean);
  const first = segments[0];
  if (first && locales.some((locale) => locale.toLowerCase() === first.toLowerCase())) {
    segments.shift();
  }

  const segment = segments[0]?.toLowerCase();
  if (!segment) return 'marketing';

  // `Object.hasOwn`, not a plain lookup, so `constructor`/`toString` never match.
  if (Object.hasOwn(PAGE_CATEGORY_BY_SEGMENT, segment)) return PAGE_CATEGORY_BY_SEGMENT[segment];

  return isArtistRouteSegment(segment) ? 'artist_page' : 'other';
};
