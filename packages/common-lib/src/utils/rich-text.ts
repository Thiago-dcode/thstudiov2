/**
 * Dependency-free rich-text helpers, safe to import from client components. They never sanitize:
 * sanitizing lives in `./sanitize-html` (server-side, pulls in `sanitize-html`).
 *
 * Stored rich text is HTML produced by the editor. Rows written before rich text existed are plain
 * text, so every read goes through `toRichTextHtml` (to render) or `htmlToText` (for text contexts).
 *
 * Every helper that has to tell the two apart takes the field's allowlist (e.g.
 * `PORTFOLIO_DESCRIPTION_ALLOWED_TAGS`): a value is HTML when it contains an opening tag from that
 * list. Allowlisting a new tag therefore needs no change here.
 */

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Keyed by the allowlist array, so a shared constant builds its pattern once.
const TAG_PATTERNS = new WeakMap<readonly string[], RegExp | null>();

/** `<tag>`, `<tag attr…>`, `<tag/>` or `<tag />` for any tag in the list, anywhere, any case. */
const allowedTagPattern = (allowedTags: readonly string[]): RegExp | null => {
  let pattern = TAG_PATTERNS.get(allowedTags);
  if (pattern === undefined) {
    const names = allowedTags.filter(Boolean).map(escapeRegExp);
    pattern = names.length ? new RegExp(`<(?:${names.join('|')})(?:\\s|/?>)`, 'i') : null;
    TAG_PATTERNS.set(allowedTags, pattern);
  }
  return pattern;
};

/**
 * True when the value is stored HTML (contains an opening tag from `allowedTags`), false for legacy
 * plain text such as `I <3 this` or `a < b & c`.
 */
export const isRichTextHtml = (value: string, allowedTags: readonly string[]): boolean =>
  allowedTagPattern(allowedTags)?.test(value) ?? false;

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

const escapeHtml = (text: string): string => text.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char]);

/**
 * Legacy plain text → HTML paragraphs: blank lines split `<p>` blocks, single newlines become `<br>`,
 * every character is escaped. Whitespace-only input returns `''`.
 */
export function plainTextToHtml(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => `<p>${escapeHtml(block).replace(/\n/g, '<br>')}</p>`)
    .join('');
}

/** Stored value → HTML to render or load into the editor. Does not sanitize. */
export function toRichTextHtml(value: string | null | undefined, allowedTags: readonly string[]): string {
  if (!value || !value.trim()) return '';
  return isRichTextHtml(value, allowedTags) ? value : plainTextToHtml(value);
}

/**
 * Dirty-check equality for rich-text fields: both sides go through {@link toRichTextHtml} (so an
 * untouched legacy plain-text value is equal to its editor form) and self-closing void tags are
 * normalised, because the stored sanitised value may hold `<br />` while the editor emits `<br>`.
 */
export function isSameRichText(
  a: string | null | undefined,
  b: string | null | undefined,
  allowedTags: readonly string[],
): boolean {
  const normalize = (value: string | null | undefined) =>
    toRichTextHtml(value, allowedTags).replace(/<(br|hr)\s*\/?>/gi, '<$1>');
  return normalize(a) === normalize(b);
}

/**
 * HTML's block-level elements: their open/close tags separate words when flattened to text.
 *
 * Every tag body in this file is matched with `[^<>]*`, never `[^>]*`: with `[^>]*` each unclosed `<`
 * scans to the end of the string, so `'<p>' + '<a'.repeat(n)` turns quadratic (seconds on ~1 MB).
 * Stored values carry no attributes (sanitized), so a real tag never contains `<`.
 */
const BLOCK_TAG_PATTERN =
  /<\/?(?:p|br|li|ul|ol|blockquote|div|h[1-6]|pre|hr|section|article|header|footer|aside|figure|figcaption|table|tr|td|th|dl|dt|dd)\b[^<>]*>/gi;

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  laquo: '«',
  raquo: '»',
  middot: '·',
  bull: '•',
  copy: '©',
  reg: '®',
  trade: '™',
};

const codePointToString = (code: number): string | null =>
  Number.isInteger(code) && code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff)
    ? String.fromCodePoint(code)
    : null;

/** One pass, so `&amp;lt;` decodes to `&lt;` and never to `<`. Unknown entities are kept as written. */
const decodeEntities = (text: string): string =>
  text.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (match, body: string) => {
    if (body[0] === '#') {
      const isHex = body[1] === 'x' || body[1] === 'X';
      const decoded = codePointToString(parseInt(body.slice(isHex ? 2 : 1), isHex ? 16 : 10));
      return decoded ?? match;
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? match;
  });

/**
 * Stored value → single-line plain text for text contexts only (React text, meta tags, JSON-LD, AI
 * input). Never feed the result to `innerHTML`: decoded entities may form markup.
 *
 * Legacy plain text only has its whitespace collapsed (no entity decoding), so the function is
 * idempotent on plain text.
 */
/**
 * Visible characters and lines of stored (sanitized) rich-text HTML, counted the way the web
 * editor's `TextLimit` counts them, so the API enforces exactly what the editor shows:
 * - chars: the text with tags removed and entities decoded (block boundaries and line breaks add nothing);
 * - lines: every paragraph, heading, list item and `<br>`, empty ones included.
 */
export function richTextStats(html: string | null | undefined): { chars: number; lines: number } {
  if (!html) return { chars: 0, lines: 0 };
  const text = html.replace(/<!--[\s\S]*?(-->|$)/g, '').replace(/<\/?[a-z!][^<>]*>/gi, '');
  const blocks = html.match(/<(?:p|h[1-6]|br)\b[^<>]*>/gi)?.length ?? 0;
  // Tiptap wraps list items in <p> (already counted); a bare <li> from another client counts itself.
  const bareItems = html.match(/<li\b[^<>]*>(?!\s*<p\b)/gi)?.length ?? 0;
  return { chars: decodeEntities(text).length, lines: blocks + bareItems };
}

export function htmlToText(value: string | null | undefined, allowedTags: readonly string[]): string {
  if (!value) return '';
  if (!isRichTextHtml(value, allowedTags)) return value.replace(/\s+/g, ' ').trim();
  const text = value
    .replace(/<!--[\s\S]*?(-->|$)/g, '')
    .replace(/<(script|style)\b[^<>]*>[\s\S]*?(<\/\1\s*>|$)/gi, '')
    // HTML block-level boundaries (a fixed HTML fact, not the allowlist) become a space so
    // "a</p><p>b" reads "a b", not "ab". Inline tags (strong, mark, …) are removed without one.
    .replace(BLOCK_TAG_PATTERN, ' ')
    .replace(/<\/?[a-z!][^<>]*>/gi, '');
  return decodeEntities(text).replace(/\s+/g, ' ').trim();
}
