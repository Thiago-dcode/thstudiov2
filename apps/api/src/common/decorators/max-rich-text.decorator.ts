import { DESCRIPTION_MAX_LINES } from '@repo/common-lib/constants/validation';
import { richTextStats } from '@repo/common-lib/utils/rich-text';
import { ValidateBy, buildMessage } from 'class-validator';

/**
 * Caps a rich-text field's visible characters and lines, counted like the web editor
 * (`richTextStats`). Put it after `@SanitizeRichText(...)`: transforms run before validation,
 * so it measures the sanitized HTML that is stored. Non-strings pass, so `@IsString()` reports them.
 */
export const MaxRichText = (maxChars: number, maxLines: number = DESCRIPTION_MAX_LINES) =>
  ValidateBy({
    name: 'maxRichText',
    constraints: [maxChars, maxLines],
    validator: {
      validate: (value: unknown) => {
        if (typeof value !== 'string') return true;
        const { chars, lines } = richTextStats(value);
        return chars <= maxChars && lines <= maxLines;
      },
      defaultMessage: buildMessage(
        (each) => `${each}$property must be at most $constraint1 characters and $constraint2 lines`,
      ),
    },
  });
