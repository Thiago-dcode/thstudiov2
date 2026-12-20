import type { EditorImageAlignment } from '../constants/limits';

/**
 * Canonical attributes of a saved `image` node in journal content. `asset_id` is the
 * `editor_assets.public_id` of an asset linked to the journal (`journal_assets`).
 */
export type JournalImageNodeAttrs = {
  asset_id: string;
  title: string | null;
  /** Author's display size from resizing (1..EDITOR_IMAGE_MAX_DISPLAY_PX). */
  width?: number;
  height?: number;
  /** Horizontal placement; omitted means left. */
  align?: EditorImageAlignment;
};

/** An `image` node as returned by journal reads: the canonical attrs plus the resolved `src` and localized `alt`. */
export type ResolvedJournalImageNodeAttrs = Omit<
  JournalImageNodeAttrs,
  'width' | 'height' | 'align'
> & {
  src: string;
  alt: string | null;
  width: number | null;
  height: number | null;
  align: EditorImageAlignment | null;
};
