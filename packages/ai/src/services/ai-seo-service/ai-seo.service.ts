import type { z } from 'zod';
import { generateText } from 'ai';
import { getAiModel, type AiModel } from '../../config/ai';
import { jsonCall, readReply } from '../llm-reply';
import { MAX_TAGS_MEDIA, MAX_TECHNIQUES_MEDIA } from '@repo/common-lib/constants/limits';
import { emitLlmUsage } from '../llm-usage';
import type { LogTraceCarrier } from '@repo/messaging/utils/job-trace';
import { logService, type LibLogger } from '@repo/logging/config/logging';
import {
  GenerateEntityMetadataResponse,
  GenerateImageAltTextResponse,
  GenerateMediaMetadataResponse,
  ImageAltTextTranslation,
  MediaArtistNotes,
  MediaMetadataPromptCategory,
  MediaSeoTranslation,
  SeoTranslation,
} from '@repo/common-lib/types/ai';
import { EnumType } from '@repo/common-lib/constants/enums';
import { AiCreditsHelper } from '@repo/common-lib/utils/ai-credits';
import { FullPortfolio } from '@repo/common-lib/types/portfolio';
import { MediaPortfolio } from '@repo/common-lib/types/media';
import { FullCollection } from '@repo/common-lib/types/collection';
import { FullService } from '@repo/common-lib/types/service';
import { UserProfile } from '@repo/common-lib/types/user';
import { mediaArtistNotesBlock } from './media-artist-notes';
import { truncateSeoText } from '@repo/common-lib/utils/seo-text';
import { htmlToText } from '@repo/common-lib/utils/rich-text';
import { COLLECTION_DESCRIPTION_ALLOWED_TAGS, PORTFOLIO_DESCRIPTION_ALLOWED_TAGS, SERVICE_DESCRIPTION_ALLOWED_TAGS } from '@repo/common-lib/constants/rich-text';
import {
  buildImageAltTextSchema,
  entityMetadataSchema,
  mediaMetadataSchema,
} from './ai-seo-schemas';
import {
  ENTITY_SEO_TITLE_MAX,
  ENTITY_SEO_TITLE_TARGET,
  ENTITY_SEO_DESCRIPTION_MAX,
  ENTITY_SEO_DESCRIPTION_TARGET,
  ENTITY_MEDIA_CONTEXT_CAP,
  MEDIA_SEO_TITLE_MAX,
  MEDIA_SEO_TITLE_TARGET,
  MEDIA_SEO_DESCRIPTION_MAX,
  MEDIA_SEO_DESCRIPTION_TARGET,
  MEDIA_SEO_ALT_MAX,
  MEDIA_SEO_FILENAME_MAX,
  SEO_LOCALES,
  SEO_SYSTEM_PROMPT,
  SEO_QUALITY_RULES,
  SEO_EXTRA_INFO,
  VIDEO_EXTRA_INFO,
  VIDEO_FRAMES_EXTRA_INFO,
  GIF_EXTRA_INFO,
  SEO_WHOLE_JUNK,
  SEO_ECHO_RE,
  SEO_PROFANITY,
  SEO_STOPWORDS,
} from './constants';

/** Minimal artist signals injected into entity SEO prompts so titles can lead with discipline + city. */
type ArtistSeoContext = {
  display_name: string | null;
  profession: string | null;
  city: string | null;
  region: string | null;
};

/**
 * What the artist contributes to a portfolio/collection prompt: WHO they are, never WHERE they are.
 * A portfolio is not the artist — a drone-shot series by a Madrid-based artist is not "in Madrid" —
 * so the location is dropped from the payload entirely rather than merely discouraged in the prompt.
 */
type ArtistSeoIdentity = Pick<ArtistSeoContext, 'display_name' | 'profession'>;

const artistIdentity = ({ display_name, profession }: ArtistSeoContext): ArtistSeoIdentity => ({
  display_name,
  profession,
});

/**
 * The text signals one image contributes to its portfolio/collection prompt. `seo_alt` matters most:
 * it is the plain literal description of what is actually in the frame, so it grounds the entity's
 * SEO in real subject matter instead of leaving the model to guess a theme.
 */
const mediaSignals = (m: MediaPortfolio) => ({
  title: m.title ?? null,
  seo_title: m.seo_title ?? null,
  seo_description: m.seo_description ?? null,
  seo_alt: m.seo_alt ?? null,
});

export class AiSeoService {
  /**
   * A logger for one operation (its `operation` default). Failures log `critical` here, which is
   * what mails the admins (no separate error logger). Built per call: never mutate a shared one.
   */
  private logFor(operation: string): LibLogger {
    return logService.lib({ defaultOptions: { channel: 'ai', operation } });
  }

  /** `model` is for tests; production uses `getAiModel()`, resolved on first use (never at construction). */
  constructor(
    private readonly modelOverride?: AiModel,
  ) { }

  static instance(model?: AiModel) {
    return new AiSeoService(model);
  }

  private get model(): AiModel {
    return this.modelOverride ?? getAiModel();
  }

  /**
   * Generate SEO metadata for a media image (or the frames sampled from a video) in ALL app
   * languages (EN/ES/PT) plus category tags, in ONE multilingual call. The image is analyzed once
   * (billed once) and rendered per locale, so covering 3 languages costs ~1.1–1.3× a single
   * language instead of 3×. `seo_filename` is language-neutral (one physical file); `category_ids`
   * are language-independent.
   *
   * `meta.media_type` decides the usage type billed — NOT how many URLs were passed — so a legacy
   * video falling back to its single poster frame still bills as a video.
   *
   * `selectedCategories` are the disciplines / art styles the ARTIST already put on this media. When
   * present they are final: the model is not asked to choose any (and is only offered TAGS), it
   * reads them as the work's true classification, and they come back first in `category_ids` so the
   * caller can replace the pivot without dropping them. Empty = the model classifies, as before.
   */
  public async generateMediaMetadata(
    mediaUrl: string | string[],
    categories: MediaMetadataPromptCategory[],
    meta: { media_id: number; user_id: number; media_type: EnumType<'MEDIA_TYPE'> | null | undefined },
    notes?: MediaArtistNotes,
    selectedCategories: MediaMetadataPromptCategory[] = [],
    log: LogTraceCarrier = {},
  ): Promise<GenerateMediaMetadataResponse> {
    try {
      this.logFor('generate-media-metadata').warn('Starting to generate metadata', {
        mediaUrl,
        categories,
        meta
      });
      const urls = (Array.isArray(mediaUrl) ? mediaUrl : [mediaUrl]).filter(Boolean);
      if (!urls.length) {
        throw new Error('Media metadata generation needs at least one image URL');
      }
      const isMultiFrame = urls.length > 1;
      // The medium comes from the row, not from the frame count: a legacy video sampled into a
      // single poster frame is still a video and must not be written up as a photograph.
      const isVideo = meta.media_type === 'VIDEO';
      const isGif = meta.media_type === 'GIF';
      const subject = isVideo
        ? isMultiFrame
          ? `${urls.length} images (frames sampled from ONE video)`
          : 'image (one frame from ONE video)'
        : isGif
          ? 'image (an animated GIF)'
          : 'image';

      const hasSelectedCategories = selectedCategories.length > 0;
      const selectedIds = [...new Set(selectedCategories.map((c) => c.id))];
      // The artist's choice is final PER KIND. Picking a discipline or style settles the work's
      // classification; picking a technique settles how it was shot. Whatever kind they left empty
      // the model still fills in, so an artist who chose only "Portrait Photography" still gets the
      // angle and framing described. TAGS are always the model's.
      const classificationFixed = selectedCategories.some(
        (c) => c.type === 'DISCIPLINE' || c.type === 'ART_STYLE',
      );
      const techniqueFixed = selectedCategories.some((c) => c.type === 'TECHNIQUE');
      // Only what the model may still choose is shown to it: offering a kind it must not choose
      // would only invite it to.
      // `ai_selectable: false` categories (how a shot was made, which pixels cannot prove),
      // `is_internal_only: true` categories (admin-only), and non-media types like `JOURNAL` are
      // never offered — and a reply naming one is rejected below, because validity is judged
      // against this same list.
      const candidateCategories = categories
        .filter((c) => c.ai_selectable !== false && c.is_internal_only !== true)
        .filter((c) => {
          if (c.type === 'TAGS') return true;
          if (c.type === 'TECHNIQUE') return !techniqueFixed;
          if (c.type === 'DISCIPLINE' || c.type === 'ART_STYLE') return !classificationFixed;
          return false;
        });

      const categoriesForPrompt = candidateCategories.map((c) => ({
        id: c.id,
        name: c.name,
        type: c.type.toLowerCase(),
      }));

      const fixedKinds = [
        classificationFixed && 'discipline or art style',
        techniqueFixed && 'technique',
      ].filter(Boolean);
      const categoryLines = [
        !classificationFixed &&
        '            · every DISCIPLINE and ART_STYLE that genuinely applies (no cap)',
        !techniqueFixed &&
        `            · up to ${MAX_TECHNIQUES_MEDIA} TECHNIQUES — how the work was shot or composed (camera angle, framing, depth of field, motion, lighting setup) that is clearly VISIBLE. A technique is never a style or a mood; skip it when nothing stands out`,
        `            · up to ${MAX_TAGS_MEDIA} TAGS describing concrete things clearly VISIBLE in the image — subject (people, dog, car), scene/place (city, beach, street), setting/light (night, sunset, studio), or mood (moody, serene)`,
      ].filter(Boolean);
      const categoryIdsRule = `- category_ids: ids from the CATEGORIES list below (each item has a "type").${hasSelectedCategories
          ? ` The artist already chose some categories (listed under ARTIST CATEGORIES below): do NOT return them and do NOT pick any other ${fixedKinds.join(' or ')}.`
          : ''
        } Include:
${categoryLines.join(', AND\n')}.
          Only ids from the list. Never invent. Do not over-tag: pick only what is clearly present. Empty array if none.`;

      // The video / GIF rules each end with a "category_ids: pick the film/motion discipline" line.
      // With the artist's classification in place that contradicts the rule above (do not choose
      // any), so it is dropped rather than left for the model to reconcile.
      const mediumRules = (rules: string) =>
        classificationFixed
          ? rules
            .split('\n')
            .filter((line) => !line.includes('category_ids:'))
            .join('\n')
          : rules;

      const selectedCategoriesBlock = hasSelectedCategories
        ? `

        ARTIST CATEGORIES (chosen by the artist — this is the work's real classification; write the SEO text around them):
        ${JSON.stringify(selectedCategories.map((c) => ({ name: c.name, type: c.type.toLowerCase() })))}`
        : '';

      const notesBlock = mediaArtistNotesBlock(notes);

      const { response: result, data, error } = await readReply(this.model, () => generateText(jsonCall(this.model, {
        messages: [
          { role: 'system', content: SEO_SYSTEM_PROMPT },
          {
            role: 'user',
            content: [
              {
                type: 'text' as const,
                text: `Analyze the ${subject} ONCE, then fill in every field.

        Field rules:
        - seo_filename: ≤${MEDIA_SEO_FILENAME_MAX} chars, lowercase, hyphens instead of spaces, only letters/numbers/"-"/"_", keyword-rich. LANGUAGE-NEUTRAL (universal/English terms) — ONE value shared by all locales.
        ${categoryIdsRule}
        - translations: for EACH locale key (${SEO_LOCALES.join(', ')}), written IN THAT LANGUAGE:
            · seo_title: ≤${MEDIA_SEO_TITLE_TARGET} chars.
            · seo_description: ≤${MEDIA_SEO_DESCRIPTION_TARGET} chars, one or two COMPLETE sentences, compelling + search-intent aligned, gallery-caption tone.
            · seo_alt: ≤${MEDIA_SEO_ALT_MAX} chars, PLAIN literal accessibility description of the actual content (not artistic).

        ${SEO_QUALITY_RULES}

        ${SEO_EXTRA_INFO.media}${isVideo ? mediumRules(VIDEO_EXTRA_INFO) : ''}${isGif ? mediumRules(GIF_EXTRA_INFO) : ''}${isVideo && isMultiFrame ? VIDEO_FRAMES_EXTRA_INFO : ''}

        CATEGORIES:
        ${JSON.stringify(categoriesForPrompt)}${selectedCategoriesBlock}${notesBlock}

        ${notesBlock ? `Base everything on the ${subject}, informed by the ARTIST NOTES.` : `Base everything on the ${subject} only.`} Ignore filename, metadata, and URL. Include a specific color/placement ONLY when clearly identifiable; never invent one.`,
              },
              ...urls.map((url) => ({ type: 'image_url' as const, image_url: { url } })),
            ],
          },
        ],
        schema: mediaMetadataSchema,
        name: 'media_metadata',
      })));

      let seoFilename: string | null = null;
      let categoryIds: number[] = [];
      let translations: MediaSeoTranslation[] = [];
      let matchesExpectedResponse = false;

      if (data) {
        const parsed = data;

        seoFilename = this.clamp(parsed.seo_filename, MEDIA_SEO_FILENAME_MAX);

        // Built from what the model was OFFERED, so with the artist's pick in place an id for any
        // non-tag category is simply not valid here, however the model came by it.
        const typeById = new Map(candidateCategories.map((c) => [c.id, c.type]));
        const validCategoryIds = [...new Set(parsed.category_ids.filter((id) => typeById.has(id)))];
        // Disciplines/styles are uncapped; TECHNIQUEs and TAGS are capped so the pivot + JSON-LD
        // keywords stay tight.
        const tagIds = validCategoryIds
          .filter((id) => typeById.get(id) === 'TAGS')
          .slice(0, MAX_TAGS_MEDIA);
        const techniqueIds = validCategoryIds
          .filter((id) => typeById.get(id) === 'TECHNIQUE')
          .slice(0, MAX_TECHNIQUES_MEDIA);
        const classificationIds = validCategoryIds.filter((id) => {
          const type = typeById.get(id);
          return type === 'DISCIPLINE' || type === 'ART_STYLE';
        });
        // The artist's categories lead: the caller replaces the whole pivot with this list, so
        // leaving them out would delete them. Only reached after a parse, so a malformed reply
        // returns [] and the pivot is left exactly as it was.
        categoryIds = [...selectedIds, ...classificationIds, ...techniqueIds, ...tagIds];

        translations = this.buildMediaTranslations(parsed.translations);
        matchesExpectedResponse = translations.some((t) => !!(t.seo_title || t.seo_description));
      } else {
        this.logFor('generate-media-metadata').warn('AI returned invalid JSON', {
          media_id: meta.media_id,
          user_id: meta.user_id,
          response_text: result.text,
          error: error.message,
        });
      }

      await this.emitUsage({
        tokens: result.usage?.totalTokens,
        user_id: meta.user_id,
        usage_type: AiCreditsHelper.metadataUsageType(meta.media_type),
        matches_expected_response: matchesExpectedResponse,
      }, log);

      const response = { seo_filename: seoFilename, category_ids: categoryIds, translations, usage: result.usage };
      this.logFor('generate-media-metadata')
        .info('Successfully generated media metadata for user ' + meta.user_id, { response });

      return response;
    } catch (error) {
      this.logFor('generate-media-metadata')
        .critical(
          `Failed to generate media metadata for media_id [${meta.media_id}] and user [${meta.user_id}] - ${error instanceof Error ? error.message : 'Unknown error'}`,
          error instanceof Error ? error : undefined,
        );
      throw error;
    }
  }

  /**
   * Generate SEO (all locales) for a portfolio from its own text context: title, description,
   * categories, media and collections. The artist's location is deliberately excluded — a portfolio
   * is about its content, not about where its author happens to live.
   */
  public async generatePortfolioMetadata(
    portfolio: FullPortfolio,
    artist: ArtistSeoContext,
    meta: { portfolio_id: number; user_id: number },
    log: LogTraceCarrier = {},
  ): Promise<GenerateEntityMetadataResponse> {
    const context = {
      artist: artistIdentity(artist),
      title: portfolio.title,
      // Stored as rich-text HTML; the model gets the text only.
      description: portfolio.description ? htmlToText(portfolio.description, PORTFOLIO_DESCRIPTION_ALLOWED_TAGS) : null,
      categories: portfolio.categories.map((c) => ({
        name: c.name,
        type: c.type.toLowerCase(),
      })),
      // Direct media + the media inside its collections. Deduped by id: the same image can sit in
      // both, and a repeat would burn one of the limited context slots for no extra signal.
      media: [...portfolio.media, ...portfolio.collections.flatMap((c) => c.media)]
        .filter((m, i, all) => all.findIndex((x) => x.id === m.id) === i)
        .slice(0, ENTITY_MEDIA_CONTEXT_CAP)
        .map(mediaSignals),

    };

    return this.generateEntityMetadata({
      entityLabel: 'portfolio',
      logName: 'generate-portfolio-metadata',
      usageType: 'GENERATE_PORTFOLIO_METADATA',
      extraInfo: SEO_EXTRA_INFO.portfolio,
      context,
      meta: { user_id: meta.user_id, entity_id: meta.portfolio_id, entity_id_key: 'portfolio_id' },
      log,
    });
  }

  /**
   * Generate SEO (all locales) for a collection from its own text context: title, description and the
   * media it holds. Like a portfolio, a collection carries no location of its own.
   */
  public async generateCollectionMetadata(
    collection: FullCollection,
    artist: ArtistSeoContext,
    meta: { collection_id: number; user_id: number },
    log: LogTraceCarrier = {},
  ): Promise<GenerateEntityMetadataResponse> {
    const context = {
      artist: artistIdentity(artist),
      title: collection.title,
      // Stored as rich-text HTML; the model gets the text only.
      description: collection.description ? htmlToText(collection.description, COLLECTION_DESCRIPTION_ALLOWED_TAGS) : null,
      media: collection.media.slice(0, ENTITY_MEDIA_CONTEXT_CAP).map(mediaSignals),
    };

    return this.generateEntityMetadata({
      entityLabel: 'collection',
      logName: 'generate-collection-metadata',
      usageType: 'GENERATE_COLLECTION_METADATA',
      extraInfo: SEO_EXTRA_INFO.collection,
      context,
      meta: { user_id: meta.user_id, entity_id: meta.collection_id, entity_id_key: 'collection_id' },
      log,
    });
  }

  /** Generate SEO (all locales) for a service from its text context. Services are searched locally,
   * so `artist.city`/`region` stay in the payload as legitimate signals. */
  public async generateServiceMetadata(
    service: FullService,
    artist: ArtistSeoContext,
    meta: { service_id: number; user_id: number },
    log: LogTraceCarrier = {},
  ): Promise<GenerateEntityMetadataResponse> {
    const context = {
      artist,
      title: service.title,
      // Stored as rich-text HTML; the model gets the text only.
      description: service.description ? htmlToText(service.description, SERVICE_DESCRIPTION_ALLOWED_TAGS) : null,
      price: service.show_price ? (service.price ?? null) : null,
      show_price: service.show_price,
      features: service.features.map((f) => f.title),
      terms: service.terms.map((t) => t.title),
      portfolio: service.portfolio
        ? { title: service.portfolio.title }
        : null,
    };

    return this.generateEntityMetadata({
      entityLabel: 'service',
      logName: 'generate-service-metadata',
      usageType: 'GENERATE_SERVICE_METADATA',
      extraInfo: SEO_EXTRA_INFO.service,
      context,
      meta: { user_id: meta.user_id, entity_id: meta.service_id, entity_id_key: 'service_id' },
      log,
    });
  }

  /** Generate SEO (all locales) for an artist profile from its own text context. This IS the artist,
   * so their city is a real signal here. */
  public async generateUserMetadata(
    profile: UserProfile,
    meta: { user_id: number },
    log: LogTraceCarrier = {},
  ): Promise<GenerateEntityMetadataResponse> {
    const context = {
      artist: {
        display_name:
          [profile.name, profile.surname].filter(Boolean).join(' ') || null,
        profession: profile.profession ?? null,
        city: profile.address?.city ?? null,
        region: profile.address?.state ?? null,
      },
      short_biography: profile.short_biography ?? null,
      biography: profile.biography ?? null,
      categories: profile.categories.map((c) => ({
        name: c.name,
        type: c.type.toLowerCase(),
      })),
    };

    return this.generateEntityMetadata({
      entityLabel: 'artist profile',
      logName: 'generate-user-metadata',
      usageType: 'GENERATE_USER_METADATA',
      extraInfo: SEO_EXTRA_INFO.user,
      context,
      meta: { user_id: meta.user_id, entity_id: meta.user_id, entity_id_key: 'user_id' },
      log,
    });
  }

  /**
   * Generate plain, literal accessibility `alt_text` for an image in the requested `languages`
   * using ONE vision structured-output call. Sanitizes each translation to `<= MEDIA_SEO_ALT_MAX`
   * chars and falls back to `EN` when `EN` was requested and valid.
   */
  public async generateImageAltText(
    imageUrl: string,
    languages: readonly EnumType<'LANGUAGE_CODE'>[],
    meta?: { editor_asset_id?: number; user_id?: number },
    log: LogTraceCarrier = {},
  ): Promise<GenerateImageAltTextResponse> {
    const url = imageUrl?.trim();
    if (!url) {
      throw new Error('Image alt text generation needs a non-empty image URL');
    }
    const uniqueLanguages = [...new Set(languages)];
    if (!uniqueLanguages.length) {
      throw new Error('Image alt text generation needs at least one language');
    }

    const opLog = this.logFor('generate-image-alt-text');
    const schema = buildImageAltTextSchema(uniqueLanguages);

    try {
      const { response: result, data, error } = await readReply(this.model, () =>
        generateText(
          jsonCall(this.model, {
            messages: [
              { role: 'system', content: SEO_SYSTEM_PROMPT },
              {
                role: 'user',
                content: [
                  {
                    type: 'text' as const,
                    text: `Analyze the image ONCE, then write a plain, literal accessibility alt text for EACH language key (${uniqueLanguages.join(', ')}), written strictly IN THAT LANGUAGE.

        Rules:
        - Each value must be <=${MEDIA_SEO_ALT_MAX} chars, PLAIN TEXT (no quotes, JSON, HTML, markdown, or emoji).
        - Describe only what is clearly visible in the image for screen-reader users (concrete subject, setting, notable action or composition).
        - Do NOT start with filler like "Image of", "Photo of", "Picture of", "Imagen de", or "Foto de".
        - Do NOT invent names, places, or details not visible in the image.
        - No profanity, slurs, or placeholder text.`,
                  },
                  { type: 'image_url' as const, image_url: { url } },
                ],
              },
            ],
            schema,
            name: 'image_alt_text',
          }),
        ),
      );

      let translations: ImageAltTextTranslation[] = [];
      let matchesExpectedResponse = false;

      if (data) {
        translations = this.buildImageAltTranslations(uniqueLanguages, data.translations);
        matchesExpectedResponse = translations.some((t) => Boolean(t.alt_text));
      } else {
        opLog.warn('AI returned invalid JSON', {
          editor_asset_id: meta?.editor_asset_id,
          user_id: meta?.user_id,
          error: error.message,
        });
      }

      if (typeof meta?.user_id === 'number') {
        await this.emitUsage(
          {
            tokens: result.usage?.totalTokens,
            user_id: meta.user_id,
            usage_type: 'GENERATE_EDITOR_ASSET_ALT_TEXT',
            matches_expected_response: matchesExpectedResponse,
          },
          log,
        );
      }

      return { translations, usage: result.usage };
    } catch (error) {
      opLog.error('Failed to generate image alt text', {
        editor_asset_id: meta?.editor_asset_id,
        user_id: meta?.user_id,
        error_name: (error as Error)?.name ?? 'Error',
      });
      throw error;
    }
  }

  private async generateEntityMetadata(params: {
    entityLabel: 'portfolio' | 'collection' | 'service' | 'artist profile';
    logName: string;
    usageType: EnumType<'LLM_USAGE_TYPE'>;
    /** Entity-specific instructions appended after the shared rules — see `SEO_EXTRA_INFO`. */
    extraInfo: string;
    context: Record<string, unknown>;
    meta: {
      user_id: number;
      entity_id: number;
      entity_id_key: 'portfolio_id' | 'collection_id' | 'service_id' | 'user_id';
    };
    /** The caller's log config: the usage job carries its trace id. */
    log: LogTraceCarrier;
  }): Promise<GenerateEntityMetadataResponse> {
    const { entityLabel, logName, usageType, extraInfo, context, meta, log } = params;

    try {

      const { response: result, data, error } = await readReply(this.model, () => generateText(jsonCall(this.model, {
        messages: [
          { role: 'system', content: SEO_SYSTEM_PROMPT },
          {
            role: 'user',
            content: `Write SEO metadata for this ${entityLabel} in ALL languages.

        For EACH locale key (${SEO_LOCALES.join(', ')}), written IN THAT LANGUAGE:
        - seo_title: ≤${ENTITY_SEO_TITLE_TARGET} chars.
        - seo_description: ≤${ENTITY_SEO_DESCRIPTION_TARGET} chars, one or two COMPLETE sentences, compelling + search-intent aligned, gallery-caption tone.

        ${SEO_QUALITY_RULES}

        ${extraInfo}

        Use ONLY the signals in CONTEXT. Analyze once, then localize per language (search-optimized phrasing, not literal translation).

        CONTEXT:
        ${JSON.stringify(context)}`,
          },
        ],
        schema: entityMetadataSchema,
        name: 'entity_metadata',
      })));

      let translations: SeoTranslation[] = [];
      let matchesExpectedResponse = false;

      if (data) {
        translations = this.buildEntityTranslations(data.translations);
        matchesExpectedResponse = translations.some((t) => !!(t.seo_title || t.seo_description));
      } else {
        this.logFor(logName).warn('AI returned invalid JSON', {
          [meta.entity_id_key]: meta.entity_id,
          user_id: meta.user_id,
          response_text: result.text,
          error: error.message,
        });
      }

      await this.emitUsage({
        tokens: result.usage?.totalTokens,
        user_id: meta.user_id,
        usage_type: usageType,
        matches_expected_response: matchesExpectedResponse,
      }, log);

      this.logFor(logName)
        .info(`Successfully generated ${entityLabel} metadata for user ${meta.user_id}`, { translations, result });

      return { translations, usage: result.usage };
    } catch (error) {
      this.logFor(logName)
        .critical(
          `Failed to generate ${entityLabel} metadata for ${meta.entity_id_key} [${meta.entity_id}] and user [${meta.user_id}] - ${error instanceof Error ? error.message : 'Unknown error'}`,
          error instanceof Error ? error : undefined,
        );
      throw error;
    }
  }

  private clamp(value: string, max: number): string | null {
    if (value.length === 0) return null;
    return value.length > max ? value.slice(0, max) : value;
  }

  /**
   * Validate one AI-generated SEO string and truncate it to `max` on a word boundary. Returns `null`
   * when the text is junk (placeholder / markup leak / no real content), keyword-stuffed, or contains
   * profanity — the caller then leaves the field empty so the entity's own title is used instead.
   * Deliberately does NOT dedupe against other rows in the DB (per product decision).
   */
  private sanitizeSeoText(value: string, max: number): string | null {
    const text = value.replace(/\s+/g, ' ').trim();
    if (text.length < 3) return null;
    // Structural leakage (JSON/HTML) — never belongs in a meta value.
    if (/[{}<>]/.test(text)) return null;
    // Whole-value junk / echoed-instruction fragments.
    if (SEO_WHOLE_JUNK.has(text.toLowerCase()) || SEO_ECHO_RE.test(text)) return null;
    // Too little character variety ("aaaaaa", "-----", "....").
    if (new Set(text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')).size < 3) return null;

    const tokens = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
    // Profanity (whole-token, so "Scunthorpe"-type substrings are safe).
    if (tokens.some((t) => SEO_PROFANITY.has(t))) return null;
    // Keyword stuffing: the same word three times in a row.
    for (let i = 0; i + 2 < tokens.length; i++) {
      if (tokens[i] === tokens[i + 1] && tokens[i] === tokens[i + 2]) return null;
    }
    // Keyword stuffing: one content word repeated too often / dominating the text.
    const content = tokens.filter((t) => t.length >= 4 && !SEO_STOPWORDS.has(t));
    if (content.length) {
      const freq = new Map<string, number>();
      let peak = 0;
      for (const w of content) {
        const n = (freq.get(w) ?? 0) + 1;
        freq.set(w, n);
        if (n > peak) peak = n;
      }
      if (peak >= 4) return null;
      if (content.length >= 4 && peak >= 3 && peak / content.length >= 0.4) return null;
    }

    if (text.length <= max) return text;
    return truncateSeoText(text, max);
  }

  /** Records the tokens one LLM call used (skipped when the provider reported none). */
  private async emitUsage(params: {
    tokens?: number;
    user_id: number;
    usage_type: EnumType<'LLM_USAGE_TYPE'>;
    matches_expected_response: boolean;
  }, log: LogTraceCarrier): Promise<void> {
    await emitLlmUsage(this.model.modelId, params, log);
  }

  /**
   * The model still writes the English connector into Spanish/Portuguese titles now and then
   * ("Fotografía aérea by Thiago Ferreira") despite the prompt rule. "de" is correct in both
   * languages, so the title is repaired rather than rejected — a rejected title falls back to the
   * English one, which is worse on an /es or /pt page.
   */
  private localizeTitleConnector(
    title: string | null,
    lc: EnumType<'LANGUAGE_CODE'>,
  ): string | null {
    if (!title || (lc !== 'ES' && lc !== 'PT')) return title;
    return title.replace(/\s+by\s+/gi, ' de ');
  }

  /** One clamped SeoTranslation per app locale; any empty locale inherits the EN value. */
  private buildEntityTranslations(raw: z.infer<typeof entityMetadataSchema>['translations']): SeoTranslation[] {
    const rows: SeoTranslation[] = SEO_LOCALES.map((lc) => {
      const v = raw[lc as keyof typeof raw];
      return {
        language_code: lc,
        seo_title: this.localizeTitleConnector(
          this.sanitizeSeoText(v.seo_title, ENTITY_SEO_TITLE_MAX),
          lc,
        ),
        seo_description: this.sanitizeSeoText(v.seo_description, ENTITY_SEO_DESCRIPTION_MAX),
      };
    });
    const en = rows.find((r) => r.language_code === 'EN');
    if (en) {
      for (const r of rows) {
        if (!r.seo_title) r.seo_title = en.seo_title;
        if (!r.seo_description) r.seo_description = en.seo_description;
      }
    }
    return rows;
  }

  /** One clamped MediaSeoTranslation per app locale; any empty field inherits the EN value. */
  private buildMediaTranslations(raw: z.infer<typeof mediaMetadataSchema>['translations']): MediaSeoTranslation[] {
    const rows: MediaSeoTranslation[] = SEO_LOCALES.map((lc) => {
      const v = raw[lc as keyof typeof raw];
      return {
        language_code: lc,
        seo_title: this.localizeTitleConnector(
          this.sanitizeSeoText(v.seo_title, MEDIA_SEO_TITLE_MAX),
          lc,
        ),
        seo_description: this.sanitizeSeoText(v.seo_description, MEDIA_SEO_DESCRIPTION_MAX),
        seo_alt: this.sanitizeSeoText(v.seo_alt, MEDIA_SEO_ALT_MAX),
      };
    });
    const en = rows.find((r) => r.language_code === 'EN');
    if (en) {
      for (const r of rows) {
        if (!r.seo_title) r.seo_title = en.seo_title;
        if (!r.seo_description) r.seo_description = en.seo_description;
        if (!r.seo_alt) r.seo_alt = en.seo_alt;
      }
    }
    return rows;
  }

  /** One sanitized alt text per requested language; empty locales inherit EN when requested and valid. */
  private buildImageAltTranslations(
    languages: readonly EnumType<'LANGUAGE_CODE'>[],
    raw: Record<string, string>,
  ): ImageAltTextTranslation[] {
    const rows: ImageAltTextTranslation[] = languages.map((lang) => ({
      lang,
      alt_text: this.sanitizeSeoText(raw[lang] ?? '', MEDIA_SEO_ALT_MAX),
    }));
    const en = rows.find((r) => r.lang === 'EN');
    if (en?.alt_text) {
      for (const r of rows) {
        if (!r.alt_text) r.alt_text = en.alt_text;
      }
    }
    return rows;
  }

}
