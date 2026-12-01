import { Transform } from 'class-transformer';
import { sanitizeRichText } from '@repo/common-lib/utils/sanitize-html';

/**
 * Normalizes and sanitizes a rich-text field on input: legacy plain text becomes `<p>` paragraphs,
 * then everything outside `allowedTags` is stripped (no attributes are ever kept). Empty-after-sanitize
 * becomes `''`.
 *
 * Only strings are transformed: `undefined` stays absent (so `@IsOptional()` still skips it) and any
 * other type passes through unchanged so `@IsString()` still rejects it.
 *
 * Pass a shared constant such as `PORTFOLIO_DESCRIPTION_ALLOWED_TAGS`, the same list the web renders with.
 */
export const SanitizeRichText = (allowedTags: readonly string[]) =>
  Transform(({ value }) => (typeof value === 'string' ? sanitizeRichText(value, allowedTags) : value));
