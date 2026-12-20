import { JOURNAL_SEARCH_MAX_LENGTH } from "./components/journal-search-form";

export const JOURNALS_PER_PAGE = 12;

type RawParam = string | string[] | undefined;

export function firstValue(raw: RawParam): string {
  return (Array.isArray(raw) ? raw[0] : raw) ?? "";
}

/** `?page=` as a positive integer; anything missing or invalid is page 1. */
export function parsePage(raw: RawParam): number {
  const value = firstValue(raw);
  const parsed = value ? Number.parseInt(value, 10) : 1;
  return Number.isFinite(parsed) && parsed > 1 ? parsed : 1;
}

/** `?q=` trimmed and capped at the search field's length. */
export function parseQuery(raw: RawParam): string {
  return firstValue(raw).trim().slice(0, JOURNAL_SEARCH_MAX_LENGTH).trim();
}

/** Path plus `?category=` / `?q=` / `?page=N`. Empty values and page 1 are omitted. */
export function journalListHref(
  path: string,
  params: { q?: string; page?: number; category?: string },
): string {
  const sp = new URLSearchParams();
  if (params.category) sp.set("category", params.category);
  if (params.q) sp.set("q", params.q);
  if (params.page && params.page > 1) sp.set("page", String(params.page));
  const qs = sp.toString();
  return qs ? `${path}?${qs}` : path;
}
