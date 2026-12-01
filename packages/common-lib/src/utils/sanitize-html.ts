import sanitizeHtmlLib from 'sanitize-html';
import { htmlToText, isRichTextHtml, toRichTextHtml } from './rich-text';

/**
 * Tags dropped together with their content. Every other disallowed tag is unwrapped and keeps its text.
 */
const NON_TEXT_TAGS = [
  'script', 'style', 'iframe', 'noscript', 'textarea', 'option', 'select', 'template', 'object',
  'embed', 'svg', 'math', 'title', 'xmp', 'noembed', 'noframes', 'head',
];

/**
 * Keep only `allowedTags`, with **no attributes on any tag** and no URL schemes. Disallowed tags are
 * unwrapped (text kept); script-like tags are dropped with their content; comments are removed.
 *
 * `allowedTags` is required so every caller states its allowlist (use a shared constant such as
 * `PORTFOLIO_DESCRIPTION_ALLOWED_TAGS`). Attributes deliberately have no option. Never throws: a
 * non-string or empty input returns `''`.
 *
 * Server-side by intent: this module pulls in `sanitize-html` (and `postcss`), so client components
 * must import `./rich-text` instead.
 */
export function sanitizeHtml(html: string, allowedTags: readonly string[]): string {
  if (typeof html !== 'string' || !html) return '';
  try {
    return sanitizeHtmlLib(html, {
      allowedTags: [...allowedTags],
      allowedAttributes: {},
      allowedSchemes: [],
      allowedSchemesByTag: {},
      allowedSchemesAppliedToAttributes: [],
      allowProtocolRelative: false,
      allowVulnerableTags: false,
      disallowedTagsMode: 'discard',
      nonTextTags: NON_TEXT_TAGS,
      parser: { lowerCaseTags: true },
    });
  } catch {
    return '';
  }
}

/**
 * The full write and render pipeline for a stored rich-text value: legacy plain text is turned into
 * paragraphs first (so it is escaped exactly once), then sanitized. Returns `''` when nothing visible
 * is left, e.g. `<p></p>` or `<p><br></p>`.
 *
 * Idempotent when `p` is allowlisted: output that kept no allowlisted tag (the only one sat in a
 * comment, an attribute or a dropped element, e.g. `<span title="<p">Tom & Jerry</span>`) is already
 * escaped text, so it is wrapped in `<p>` to read back as HTML instead of legacy text that would be
 * escaped a second time.
 */
export function sanitizeRichText(value: string | null | undefined, allowedTags: readonly string[]): string {
  // Legacy detection uses the same allowlist, so allowlisting a tag needs no other change.
  const sanitized = sanitizeHtml(toRichTextHtml(value, allowedTags), allowedTags);
  if (htmlToText(sanitized, allowedTags) === '') return '';
  if (!isRichTextHtml(sanitized, allowedTags) && allowedTags.includes('p')) return `<p>${sanitized}</p>`;
  return sanitized;
}
