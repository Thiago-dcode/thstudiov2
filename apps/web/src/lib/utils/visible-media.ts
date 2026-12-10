type MaybeVisibleMedia = {
  thumbnail?: string | null;
  /** Only on the owner's editor read, which also loads switched-off media. */
  is_active?: boolean;
};

const isVisible = (media: MaybeVisibleMedia) =>
  Boolean(media.thumbnail) && media.is_active !== false;

/**
 * Whether the public can see an entity's media, derived from the owner's editor read (deleted and
 * blocked media are never loaded; switched-off and still-processing ones are, so they are checked
 * here). Mirrors the API's emptiness rule: direct media, or media inside an attached collection.
 * An entity without any is a 404 for everyone, so the editor must not link to it.
 */
export function hasVisibleMedia(entity: {
  media: MaybeVisibleMedia[];
  collections?: { media: MaybeVisibleMedia[] }[];
}): boolean {
  return (
    entity.media.some(isVisible) ||
    (entity.collections ?? []).some((collection) =>
      collection.media.some(isVisible),
    )
  );
}
