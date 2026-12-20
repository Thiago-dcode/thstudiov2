/**
 * Types for the dedicated sitemap endpoints (`/api/v1/sitemap/*`). These power the Next.js
 * sharded sitemap index and are intentionally lean — only what a `<url>` entry needs.
 *
 * `images` are already resolved to absolute URLs by the API (the repositories return raw storage
 * paths; the sitemap service signs them via `Helpers.getAsset`). Once CloudFront lands, the same
 * call yields stable URLs with no shape change here.
 */

export interface SitemapCounts {
  artists: number;
  portfolios: number;
  collections: number;
  services: number;
  media: number;
  journals: number;
  official_journals: number;
}

/** Artist profile URL data. `is_paid` drives ordering (paid users into the earliest shards). */
export interface SitemapArtistItem {
  username: string;
  updated_at: string;
  is_paid: boolean;
  /** Cover images (avatar/banner) for the image-sitemap extension. */
  images: string[];
}

/** A slugged entity (portfolio / collection / service) URL, keyed by `username` + `slug`. */
export interface SitemapEntityItem {
  username: string;
  slug: string;
  updated_at: string;
  /** Gallery/cover images for the image-sitemap extension. */
  images: string[];
}

/** An official platform journal URL (`/journals/{category_slug}/{slug}`), with no artist username prefix. */
export interface SitemapOfficialJournalItem {
  slug: string;
  /** The journal's primary public category (journals without one are not listed). */
  category_slug: string;
  updated_at: string;
  /** Cover image for the image-sitemap extension. */
  images: string[];
}

/**
 * A media detail URL, keyed by `username` + `public_id`. Separate from {@link SitemapEntityItem}
 * because media is addressed by `public_id`, not a slug — and it maps to the PRIMARY media URL
 * (`/{username}/media/{public_id}`), which the nested portfolio/collection views
 * canonicalize to.
 */
export interface SitemapMediaItem {
  username: string;
  public_id: string;
  updated_at: string;
  /** The media's own image, for the image-sitemap extension. */
  images: string[];
  /** Video-sitemap data; null for images and GIFs. */
  video: SitemapVideo | null;
}

/** What a `<video:video>` entry needs. URLs are absolute; text is the media's English text. */
export interface SitemapVideo {
  content_url: string;
  thumbnail_url: string;
  title: string | null;
  description: string | null;
  publication_date: string;
  /** Whole seconds; null for videos processed before durations were stored. */
  duration_seconds: number | null;
}
