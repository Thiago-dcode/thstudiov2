/**
 * What GA4 is allowed to see of a URL. Google's terms forbid personal data in hits, and some of our
 * URLs carry it: one-time tokens mailed to the visitor (in the path) and `?email=`, `?ref=`,
 * `?token=` (in the query). So every page view is sent with a rebuilt URL:
 * - the query keeps only campaign attribution (`utm_*`), everything else is dropped;
 * - the segment after a secret-bearing route is replaced by `:token`;
 * - inside the atelier, the segment after `edit` (a private portfolio/collection/service slug) is
 *   replaced by `:slug`, so `/atelier/portfolios/edit/:slug`. Public artist paths keep the username;
 * - the hash is dropped.
 *
 * ADDING A ROUTE WITH A SECRET IN THE PATH: add its parent segment to {@link SECRET_SEGMENT_PARENTS}.
 * ADDING AN ATELIER ROUTE WITH A PRIVATE DYNAMIC SEGMENT: mask it in {@link maskAtelierSegment}
 * (`edit/<slug>` is already covered for every module).
 */
import { SUPPORTED_LOCALES } from "@/i18n/routing";

/** Segments whose NEXT segment is a secret, e.g. `/wait-list/<token>`, `/es/email-preferences/<token>`. */
const SECRET_SEGMENT_PARENTS = new Set(["wait-list", "email-preferences"]);

const ATELIER_SEGMENT = "atelier";

const isForwardedParam = (name: string) => name.startsWith("utm_");

const isLocale = (segment: string | undefined) =>
  !!segment &&
  (SUPPORTED_LOCALES as readonly string[]).includes(segment.toLowerCase());

/** `['', 'es', 'atelier', …]` or `['', 'atelier', …]`: an atelier path, locale prefix optional. */
const isAtelierPath = (segments: string[]) =>
  segments[1] === ATELIER_SEGMENT ||
  (isLocale(segments[1]) && segments[2] === ATELIER_SEGMENT);

const maskAtelierSegment = (segment: string, previous: string | undefined) =>
  previous === "edit" ? ":slug" : segment;

export const sanitizePath = (pathname: string): string => {
  const segments = pathname.split("/");
  const atelier = isAtelierPath(segments);
  return segments
    .map((segment, i, all) => {
      if (!segment || i === 0) return segment;
      const previous = all[i - 1];
      if (SECRET_SEGMENT_PARENTS.has(previous ?? "")) return ":token";
      return atelier ? maskAtelierSegment(segment, previous) : segment;
    })
    .join("/");
};

export const sanitizeQuery = (search: string): string => {
  const kept = new URLSearchParams();
  for (const [name, value] of new URLSearchParams(search)) {
    if (isForwardedParam(name)) kept.append(name, value);
  }
  const query = kept.toString();
  return query ? `?${query}` : "";
};

/** Same-origin URLs are sanitized; another site's URL is kept as the browser handed it over. */
export const sanitizeUrl = (href: string, origin: string): string => {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return "";
  }
  if (url.origin !== origin) return href;
  return `${url.origin}${sanitizePath(url.pathname)}${sanitizeQuery(url.search)}`;
};
