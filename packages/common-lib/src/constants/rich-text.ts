/**
 * The only tags a portfolio description may contain. The API sanitizes against this list on write and
 * the web sanitizes against it again on render, so both call sites import it instead of spelling their
 * own. No attributes are ever allowed on any tag, so `mark` is a single-colour highlight styled by CSS
 * tokens (a multicolour highlight would need `style`, which is never allowed).
 */
export const PORTFOLIO_DESCRIPTION_ALLOWED_TAGS = [
  'p', 'br', 'strong', 'em', 's', 'mark', 'ul', 'ol', 'li', 'blockquote',
] as const;
