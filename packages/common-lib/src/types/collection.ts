import { CollectionSchema } from "../schemas/collection";
import { OffsetPaginationRequest } from "./request";
import { MediaPortfolio } from "./media";

// ==================== COLLECTION TYPES ====================

export type CollectionPortfolio = Pick<CollectionSchema, 'id' | 'title' | 'slug' | 'is_featured' | 'is_highlight' | 'is_active' | 'description'> & {
  position: number
};

export type CollectionMedia = Pick<MediaPortfolio, 'id' | 'thumbnail' | 'title' | 'position'>;

export type FullCollectionMedia =MediaPortfolio;

export type Collection = CollectionSchema & {
  media: CollectionMedia[];
};

// The atelier list item (`GET /collections/mine`): `media` holds only the visible media (covers),
// and `has_visible_media` false means the collection is empty, so it is not public anywhere.
export type OwnerCollection = Collection & { has_visible_media: boolean };

export type FullCollection = CollectionSchema & {
  media: FullCollectionMedia[];
  /** Distinct content tags aggregated across the collection's media, localized (detail fetch only). */
  tags?: string[];
};

// The collection before/after one in its artist's public list, for prev/next links.
export type CollectionNeighbour = Pick<CollectionSchema, 'id' | 'slug' | 'title'>;

export type CollectionNeighbours = {
  next: CollectionNeighbour | null;
  prev: CollectionNeighbour | null;
};

// The public collection page: the full collection plus its neighbours in the artist's list.
export type PublicFullCollection = FullCollection & CollectionNeighbours;

// Collection attached to a portfolio via `portfolio_collection`.
// `position` refers to the collection's position within the portfolio.
/** `position` here is the portfolio pivot order, not `collections.position`. */
export type PortfolioCollection = Collection & {
  position: number;
  media: CollectionMedia[];
};

// Collection attached to a portfolio via `portfolio_collection`.
// `position` refers to the collection's position within the portfolio.
/** `position` here is the portfolio pivot order, not `collections.position`. */
export type FullPortfolioCollection =Omit<Collection, 'media'> & {
  position: number;
  media: FullCollectionMedia[];
};

export type CollectionIndexRequest = OffsetPaginationRequest & {
  user_id?: number;
  is_featured?: boolean;
  is_highlight?: boolean;
  is_active?: boolean;
  blocked?: boolean;
};

type InternalCollectionFields =
  | 'id'
  | 'created_at'
  | 'updated_at'
  | 'is_featured'
  | 'seo_title'
  | 'seo_description'
  | 'seo_generated_at'
  | 'is_indexable'
  | 'position';

export type CreateCollectionInput = Omit<CollectionSchema, InternalCollectionFields | 'is_active'> & {
  is_active?: boolean;
  media?: { id: number; position: number }[];
};

/**
 * What the client actually sends. The slug is derived from the title by the API and frozen
 * at creation, so clients never supply one — `CreateCollectionInput` keeps `slug` because it
 * is also the repository's write shape.
 */
export type CreateCollectionPayload = Omit<CreateCollectionInput, 'slug'>;

/**
 * Single source of truth for the create/update collection form.
 * Media is kept as full objects (for the UI) instead of `{ id, position }`.
 */
export type CollectionInput = Partial<Omit<CreateCollectionPayload, 'media'>> & {
  media: FullCollectionMedia[];
};

export type UpdateCollectionInput = Partial<
  Omit<CollectionSchema, InternalCollectionFields>
> & {
  media: { id: number; position: number }[];
};

/** Update payload as sent by the client. Renaming never re-slugs, so `slug` is not sendable. */
export type UpdateCollectionPayload = Omit<UpdateCollectionInput, 'slug'>;
