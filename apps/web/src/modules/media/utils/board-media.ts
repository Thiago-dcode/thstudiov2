import type { Media, MediaPortfolio } from "@repo/common-lib/types/media";

/** The fields a media board tile draws, refreshed when a save, AI run or cover change lands. */
export const BOARD_MEDIA_FIELDS = [
  "title",
  "seo_alt",
  "seo_title",
  "seo_description",
  "seo_filename",
  "thumbnail",
  "url",
  "video_preview",
  "shape",
  "aspect_ratio",
  "media_type",
  "is_highlight",
] as const satisfies readonly (keyof MediaPortfolio & keyof Media)[];

/**
 * A board item showing a media's newly landed fields. Only what the tile draws: never the whole
 * record (categories, counts) in a draft. `is_active` drives the tile's "Private" marker; saved
 * items may not carry it yet. `position` and every other key stay. Returns `item` itself when it
 * already shows them, so callers can keep their state as it is. No id matching: callers pick the
 * item (and, on a mixed board, check it is a media).
 */
export function mergeBoardMedia<T extends MediaPortfolio>(
  item: T,
  media: Media,
): T {
  if (
    BOARD_MEDIA_FIELDS.every((key) => item[key] === media[key]) &&
    item.is_active === media.is_active
  )
    return item;
  const next: T = { ...item, is_active: media.is_active };
  for (const key of BOARD_MEDIA_FIELDS) {
    Object.assign(next, { [key]: media[key] });
  }
  return next;
}
