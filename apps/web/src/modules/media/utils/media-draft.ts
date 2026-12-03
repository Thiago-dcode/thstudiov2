import type { CategoryBase } from "@repo/common-lib/types/category";
import type {
  Media,
  UpdateManyMediaFields,
  UpdateMediaInput,
} from "@repo/common-lib/types/media";

export const EDITABLE_TEXT_FIELDS = [
  "title",
  "description",
  "seo_title",
  "seo_description",
  "seo_alt",
] as const;
export type EditableTextField = (typeof EDITABLE_TEXT_FIELDS)[number];

/**
 * What an edit draft holds: the update fields plus the picked categories as objects (the picker
 * needs their names; the provider turns them into `category_ids` on save).
 */
export type MediaDraft = UpdateMediaInput & { categories?: CategoryBase[] };

export const categoryIds = (categories: CategoryBase[] | undefined) =>
  (categories ?? [])
    .map((c) => c.id)
    .sort((a, b) => a - b)
    .join(",");

/**
 * A fresh draft seeded from the saved media. `location` and `categories` are left out on purpose:
 * absent means "keep what is saved" — and for categories, "[]" would mean "clear them".
 */
export function draftFromMedia(media: Media): MediaDraft & { user_id: number } {
  return {
    user_id: media.user_id,
    title: media.title ?? "",
    description: media.description ?? "",
    seo_title: media.seo_title ?? "",
    seo_description: media.seo_description ?? "",
    seo_alt: media.seo_alt ?? "",
    is_active: media.is_active,
  };
}

/** The place is compared by label: the client never holds the saved row's geocoder id. */
const locationDiffers = (draft: MediaDraft, saved: Media) =>
  "location" in draft &&
  (draft.location?.formatted ?? null) !== (saved.location?.formatted ?? null);

const categoriesDiffer = (draft: MediaDraft, saved: Media) =>
  "categories" in draft &&
  categoryIds(draft.categories) !== categoryIds(saved.categories);

const isActiveDiffers = (draft: MediaDraft, saved: Media) =>
  "is_active" in draft && draft.is_active !== saved.is_active;

const textDiffers = (draft: MediaDraft, saved: Media, key: EditableTextField) =>
  (draft[key] ?? "") !== (saved[key] ?? "");

/**
 * Whether a draft would change anything if saved. Always compared against the *saved* media —
 * never against a copy the draft has been merged into, or reverting a field would still read as
 * a change.
 */
export function draftDiffersFromSaved(
  draft: MediaDraft,
  saved: Media,
): boolean {
  return (
    categoriesDiffer(draft, saved) ||
    locationDiffers(draft, saved) ||
    isActiveDiffers(draft, saved) ||
    EDITABLE_TEXT_FIELDS.some((key) => textDiffers(draft, saved, key))
  );
}

/**
 * Whether a provider upload entry holds an edit the user has not saved. An edit draft is always
 * seeded by `draftFromMedia`, so an entry without a `title` key (a failed delete, say) holds none.
 */
export function isUnsavedDraft(upload: {
  action: string;
  pending: boolean;
  data?: unknown;
  deleted?: boolean;
  input: object;
}): boolean {
  return (
    upload.action === "edit" &&
    !upload.data &&
    !upload.deleted &&
    !upload.pending &&
    "title" in upload.input
  );
}

/** Whether a draft holds its own unsaved change to any field the batch `update` writes. */
export function draftConflictsWithBatch(
  draft: MediaDraft,
  saved: Media,
  update: UpdateManyMediaFields,
): boolean {
  return (
    (update.title !== undefined && textDiffers(draft, saved, "title")) ||
    (update.category_ids !== undefined && categoriesDiffer(draft, saved)) ||
    (update.location !== undefined && locationDiffers(draft, saved)) ||
    (update.is_active !== undefined && isActiveDiffers(draft, saved))
  );
}

/**
 * Moves an unsaved draft on top of a saved batch edit: every field the batch wrote takes the batch
 * result (or a later save of the draft would revert it), every other edit stays as it was.
 */
export function rebaseDraftOnBatch<T extends MediaDraft>(
  draft: T,
  update: UpdateManyMediaFields,
  saved: Media,
): T {
  const next: T = { ...draft };
  if (update.title !== undefined) next.title = saved.title ?? "";
  if (update.is_active !== undefined) next.is_active = saved.is_active;
  // Absent means "keep what is saved", which is now the batch's value.
  if (update.location !== undefined) delete next.location;
  if (update.category_ids !== undefined) {
    delete next.categories;
    delete next.category_ids;
  }
  return next;
}
