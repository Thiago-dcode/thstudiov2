import { z } from 'zod';
import type { ContentModerationFields } from '@repo/common-lib/types/ai';
import { MODERATION_SEVERITY } from '@repo/common-lib/constants/enums';

/**
 * Reply contracts of the moderation calls; see `ai-response-schemas.ts` for how
 * `LLMService.completeToJson` uses them. Keep them stable: the provider caches the schema.
 */

const CONTENT_TYPES = [
  'photograph', 'painting', 'illustration', 'digital_art', 'mixed_media', 'unknown',
] as const satisfies readonly ContentModerationFields['content_type'][];

export const contentModerationSchema = z.object({
  is_allowed: z.boolean(),
  severity: z.number().int().min(MODERATION_SEVERITY.SAFE).max(MODERATION_SEVERITY.CRITICAL),
  content_type: z.enum(CONTENT_TYPES),
  reason: z.string().describe('Empty when severity is 6 or lower.'),
});

export const reviewValidationSchema = z.object({
  is_valid: z.boolean(),
  not_valid_reason: z
    .string()
    .describe('Very short English note for developers. Empty string when is_valid is true.'),
});
