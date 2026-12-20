import { z } from 'zod';
import type { EnumType } from '@repo/common-lib/constants/enums';

/**
 * The reply contract of every AiSeoService call. `generateText` turns each schema into
 * the provider's strict JSON schema (every property required, no extra keys) and validates the
 * reply against the same schema, so the `.describe()` texts are what tells the model what to write.
 * Build them once and keep them stable: the provider caches the processed schema, and a new one
 * costs extra latency on its first request. Length limits are NOT expressed here (`maxLength` is
 * not a supported keyword): the prompt asks for them and `sanitizeSeoText` enforces them.
 */

const SEO_TITLE = z.string().describe('SEO title, plain text.');
const SEO_DESCRIPTION = z.string().describe('One or two complete sentences, plain text.');

/** One object per locale. Keep the keys in step with `SEO_LOCALES`. */
const perLocale = <T extends z.ZodType>(fields: T) =>
  z.object({
    EN: fields.describe('Written in EN.'),
    ES: fields.describe('Written in ES.'),
    PT: fields.describe('Written in PT.'),
  });

export const mediaMetadataSchema = z.object({
  seo_filename: z
    .string()
    .regex(/^[a-z0-9_-]+$/)
    .describe('Lowercase, hyphen-separated, language-neutral file name without extension.'),
  category_ids: z.array(z.number().int()).describe('Ids from the CATEGORIES list only.'),
  translations: perLocale(
    z.object({
      seo_title: SEO_TITLE,
      seo_description: SEO_DESCRIPTION,
      seo_alt: z.string().describe('Literal accessibility description of the visible content.'),
    }),
  ),
});

export const entityMetadataSchema = z.object({
  translations: perLocale(z.object({ seo_title: SEO_TITLE, seo_description: SEO_DESCRIPTION })),
});

const imageAltTextSchemaCache = new Map<string, z.ZodObject<{ translations: z.ZodObject<Record<string, z.ZodString>> }>>();

/**
 * Cached strict JSON schema for {@link AiSeoService.generateImageAltText}. Keyed by the sorted
 * requested language codes so OpenAI's schema cache stays warm across calls.
 */
export const buildImageAltTextSchema = (languages: readonly EnumType<'LANGUAGE_CODE'>[]) => {
  const sorted = [...new Set(languages)].sort();
  const key = sorted.join(',');
  const cached = imageAltTextSchemaCache.get(key);
  if (cached) return cached;

  const shape: Record<string, z.ZodString> = {};
  for (const lang of sorted) {
    shape[lang] = z
      .string()
      .describe(`Plain, literal accessibility alt text of the visible image content, written in ${lang}.`);
  }

  const schema = z.object({
    translations: z.object(shape),
  });
  imageAltTextSchemaCache.set(key, schema);
  return schema;
};
