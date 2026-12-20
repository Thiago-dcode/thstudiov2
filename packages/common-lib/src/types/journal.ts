import type { EnumType } from '../constants/enums';
import type { JournalSchema } from '../schemas/journal';
import type { OffsetPaginationRequest } from './request';

export type TiptapMark = {
  type: string;
  attrs?: Record<string, unknown>;
};

export type TiptapNode = {
  type: string;
  attrs?: Record<string, unknown>;
  content?: TiptapNode[];
  marks?: TiptapMark[];
  text?: string;
};

/** Root Tiptap ProseMirror document stored in `journals.content` (JSONB). */
export type TiptapContent = {
  type: 'doc';
  content?: TiptapNode[];
};

export type JournalAuthor = {
  id: number;
  username: string;
  name: string | null;
  surname: string | null;
  avatar: string | null;
  profession?: string | null;
  is_share_ready?: boolean;
};

export type JournalCategoryItem = {
  id: number;
  name: string;
  slug: string;
  type?: EnumType<'CATEGORY_TYPE'>;
};

/** A category tab on the public `/journals` index (only categories with a public journal). */
export type JournalCategoryFilterItem = {
  id: number;
  name: string;
  slug: string;
  journal_count: number;
};

export type Journal = Omit<JournalSchema, 'content'> & {
  content: TiptapContent;
};

export type JournalListItem = Omit<Journal, 'content'> & {
  /** `seo_description` when non-blank, else a plain-text excerpt (<=160 chars) of the body. */
  excerpt: string;
  author: JournalAuthor;
  categories: JournalCategoryItem[];
  /** Lowest-id public JOURNAL category slug; null when none (no public URL). Official reads only. */
  primary_category_slug?: string | null;
};

/** Single-journal read: the full body, no list `excerpt`. */
export type FullJournal = Journal & {
  author: JournalAuthor;
  categories: JournalCategoryItem[];
  /** Lowest-id public JOURNAL category slug; null when none (no public URL). Official reads only. */
  primary_category_slug?: string | null;
};

/** The journal before/after one in its artist's public list, for prev/next links. */
export type JournalNeighbour = Pick<
  JournalSchema,
  'id' | 'slug' | 'title' | 'cover_image'
> & {
  /** Set on official neighbours only. */
  primary_category_slug?: string | null;
};

export type JournalNeighbours = {
  next: JournalNeighbour | null;
  prev: JournalNeighbour | null;
};

/** The public artist journal page: the full journal plus its neighbours in the artist's list. */
export type PublicFullJournal = FullJournal & JournalNeighbours;

export type CreateJournalInput = {
  title: string;
  content: TiptapContent;
  cover_image?: string | null;
  seo_title?: string | null;
  seo_description?: string | null;
  category_ids: number[];
  is_official?: boolean;
  is_active?: boolean;
};

export type UpdateJournalInput = Partial<CreateJournalInput>;

export type JournalIndexRequest = OffsetPaginationRequest & {
  category_id?: number;
  category_slug?: string;
  q?: string;
  is_official?: boolean;
  is_active?: boolean;
};
