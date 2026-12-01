import { LLMCompletionResponse, LLMService } from '@repo/backend-lib/services/llm-service';
import { MAX_TAGS_MEDIA, MAX_TECHNIQUES_MEDIA } from '@repo/common-lib/constants/limits';
import { QueueHelper } from '@repo/backend-lib/utils';
import { openAiLLMConfig } from '@repo/backend-lib/config/llm';
import type { LogTraceCarrier } from '../../utils/job-trace';
import { logService, type LibLogger } from '../../config/logging';
import {
  ContentModerationFields,
  GenerateEntityMetadataResponse,
  GenerateMediaMetadataResponse,
  MediaArtistNotes,
  MediaMetadataPromptCategory,
  MediaSeoTranslation,
  SeoTranslation,
} from '@repo/common-lib/types/ai';
import { EnumType, MODERATION_SEVERITY } from '@repo/common-lib/constants/enums';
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
import { contentModerationFormat, entityMetadataFormat, mediaMetadataFormat } from './ai-response-schemas';

/**
 * `*_MAX` is the hard cap `sanitizeSeoText` enforces; `*_TARGET` is what the prompt asks for. The
 * model regularly overshoots the number it is given, so asking for exactly the cap produced text that
 * then had to be cut mid-sentence ("…showcasing urban life and"). Titles also carry the site's
 * ` · A11STUDIO` suffix (12 chars), so a 50-char title still fits Google's ~60-char display.
 */
const ENTITY_SEO_TITLE_MAX = 60;
const ENTITY_SEO_TITLE_TARGET = 50;
const ENTITY_SEO_DESCRIPTION_MAX = 160;
const ENTITY_SEO_DESCRIPTION_TARGET = 145;
const ENTITY_MEDIA_CONTEXT_CAP = 24;
const MEDIA_SEO_TITLE_MAX = 60;
const MEDIA_SEO_TITLE_TARGET = 50;
const MEDIA_SEO_DESCRIPTION_MAX = 160;
const MEDIA_SEO_DESCRIPTION_TARGET = 145;
const MEDIA_SEO_ALT_MAX = 125;
const MEDIA_SEO_FILENAME_MAX = 100;

/** App languages we generate SEO for, in one multilingual call. Matches i18n `LANGUAGE_CODE`. */
const SEO_LOCALES: EnumType<'LANGUAGE_CODE'>[] = ['EN', 'ES', 'PT'];

/** Structured Outputs schemas, built once so every call sends the identical (cacheable) schema. */
const MEDIA_METADATA_FORMAT = mediaMetadataFormat(SEO_LOCALES);
const ENTITY_METADATA_FORMAT = entityMetadataFormat(SEO_LOCALES);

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

/** Shared instruction block kept as a STABLE prefix so OpenAI prompt-caching can discount batch runs. */
const SEO_SYSTEM_PROMPT =
  'You are an SEO copywriter for an online art marketplace. You write metadata that ranks in Google (and Google Images) and also reads like art-world writing. You write it in every requested language.';

/**
 * Quality rules shared by media + entity prompts (kept identical so caching stays effective).
 * Deliberately LOCATION-NEUTRAL: place handling differs per entity and is appended via
 * `SEO_EXTRA_INFO`, so nothing here may nudge the model toward naming a city.
 */
const SEO_QUALITY_RULES = `Quality rules (apply to every language):
        - FRONT-LOAD the primary keyword; art-catalog voice. Priority of signals: art style → discipline/medium → subject.
        - Real searchable terms first; evocative but NEVER keyword-stuffed. Write natural, human, art-world prose — never repeat the same word/phrase to try to rank; each word must earn its place.
        - NEVER include: the platform/brand name, the artist's username/handle/login, or filler words used as padding ("portfolio", "gallery", "collection", "photo").
        - If provided title/description look like placeholder, lorem, or non-descriptive text, IGNORE them and build from the real signals (style, discipline, subject, categories).
        - The artist's real name may appear only at the end, and only if it is a real personal name (not a handle).
        - Do NOT invent a style, medium, or subject that is not clearly present. When unsure, stay generic and honest — but ALWAYS return a real, descriptive phrase (never "untitled", "n/a", or a placeholder).
        - Every field is PLAIN TEXT: no quotes, JSON, HTML, markdown, or emoji inside the value.
        - No profanity, slurs, or offensive language — this text is public and indexed.
        - Write each locale ENTIRELY in its own language, connectors included: Spanish/Portuguese use "por", never "by"; "en"/"em", never "in".
        - When a title combines a name and a descriptor, separate them with " — " (never run them together: "Amsterdam 2026 — Canal Photography", not "Amsterdam 2026 Canal Photography").
        - Descriptions must END as a complete sentence inside the limit — they are never trimmed for you. Never tack the artist's name on after the last sentence.
        Good title examples: "Minimalist Logo & Brand Design", "Analog Portrait Photography", "Brutalist Architecture Photography", "Fine-Art Wedding Photography".`;

/**
 * Per-entity instructions appended to the shared rules. A work's location and its AUTHOR's location
 * are different facts: a portfolio/collection is about its own content, while a service and an artist
 * profile are sold and searched locally ("wedding photographer in Madrid") — so only those two may
 * use the artist's city.
 */
const SEO_EXTRA_INFO = {
  portfolio: `Portfolio specifics:
        - A portfolio is an artist's curated BEST-OF within ONE discipline or style, gathered from many different projects — a "Wedding Photography" portfolio holds the strongest shots from every wedding they ever shot. Clients read it to judge skill and decide whether to hire.
        - So write a DISCIPLINE/STYLE page, not one shoot: read the media (titles, descriptions, alt) and the categories, and name the craft and style they have IN COMMON. Never describe a single image.
        - LOCATION: never name a city, region or country unless it appears literally in this portfolio's own title or description. There is no location in CONTEXT and you must not infer one — not from the artist, the language, the style or the subject. Aerial, landscape or studio work is not "in" anywhere. No place at all is the correct, expected outcome.
        - seo_title: start from the portfolio's own title when it is descriptive, then say what the work IS. Shape: "<title> — <medium/subject>", optionally "by <artist real name>" at the end. If the title is generic ("My Work", "Portfolio 1"), ignore it and build from the categories and media instead.
        - seo_description: one or two sentences summarizing the body of work — recurring subject, medium/technique, and the mood a visitor will actually see. Concrete nouns over adjectives; no calls to action.
        Good: "Above the Coast — Aerial Drone Photography by Jhon Doe" / "Analog portraits on 35mm film, close-framed and grain-heavy, lit by soft window light."
        Bad: "Aerial Photography in Madrid — Minimalist Views" (invented a city that appears nowhere in CONTEXT).`,
  collection: `Collection specifics:
        - A collection is ONE project, event or session kept together — "Maria & João Wedding 2024" holds the photos delivered from that single shoot. The artist's portfolio is the curated best-of across many projects; this is the record of one of them.
        - So stay SPECIFIC: keep the identity in its own title (client or event name, year) and describe THIS occasion. Do not generalize it into a discipline page — the portfolio already owns the broad term, and the two pages must not compete for the same search.
        - Its SEO otherwise comes from the media: read their titles, descriptions and alt, and name the thread that ties them together.
        - LOCATION: never name a city, region or country unless it appears literally in this collection's own title or description. Do not infer one. No place at all is the correct outcome.
        - seo_title: keep the specific project identity, then what the set shows. If the title is generic, build from the media instead.
        - seo_description: one or two sentences on the shared subject, medium and mood of this one project.`,
  service: `Service specifics:
        - This is something a client HIRES: write for commercial intent — what is delivered, for whom.
        - LOCATION: artist.city / artist.region are REAL signals here (services are searched locally). Use them when present, placed naturally at the end. Never invent a place; omit it when both are empty.
        Good: "Fine-Art Wedding Photography in Tuscany", "Brutalist Architecture Photography — Madrid".`,
  user: `Artist profile specifics:
        - This page IS the artist, so the shared rule about keeping the real name to the end does NOT apply: LEAD with their real name — it is the entity being searched for.
        - LOCATION IS REQUIRED here. Artists are hired locally, so the title must ALWAYS end with artist.city (fall back to artist.region). Omit the place ONLY when both are empty — and never invent one.
        - seo_title shape: "<Real Name> — <Discipline/Speciality> in <City>". Name the speciality the way a client would search for it, using profession + categories.
        - If there is no real personal name, lead with the speciality instead and keep the city: "<Discipline/Speciality> in <City>".
        - seo_description: one or two sentences — what they make, who they make it for, and where they work. Grounded in the biography and categories; never invented.
        Good: "Jhon Doe — Motion Graphics Designer in Madrid", "Maria Silva — Analog Portrait Photographer in Lisbon".`,
  media: `Image specifics:
        - LOCATION: include a specific place ONLY when it is unmistakably identifiable in the image itself (a landmark you can actually name), or when the artist states it in the ARTIST NOTES. Never infer one from anything else.`,
} as const;

/**
 * Appended to {@link SEO_EXTRA_INFO.media} for every VIDEO, whatever the frame count — the medium
 * is decided by `media_type`, not by how many images were sampled, so a legacy video that falls
 * back to its single poster frame is still described as a video.
 *
 * The model only ever sees stills, so left to itself it writes photography copy: the stored
 * `.mp4` came back as `…-desert-horizon-photography`. The shared `SEO_QUALITY_RULES` examples are
 * all photography ones and pull in the same direction, hence the explicit override here.
 *
 * Kept as an addition rather than a rewrite of the image block so the shared prefix — and
 * OpenAI's prompt-caching discount on it — stays identical between image and video calls.
 */
const VIDEO_EXTRA_INFO = `

        Video specifics:
        - THE MEDIUM IS VIDEO: what you are describing is a moving-image piece stored as an .mp4, never a photo. Write it as video — "video", "film", "footage", "cinematography", "motion", "reel" — and NEVER use "photography", "photo", "photograph", "picture", "still" or "shot" as the medium, in any field or language. The title examples above are photography ones: copy their SHAPE, not their medium.
        - seo_filename must say it is video: end it with a moving-image word ("-video", "-footage", "-cinematography"), never with "-photography".
        - category_ids: when a discipline exists for both media, pick the film/video/motion one over its photography equivalent.`;

/** Appended after {@link VIDEO_EXTRA_INFO} when a video was sampled into SEVERAL frames. */
const VIDEO_FRAMES_EXTRA_INFO = `
        - The images are frames sampled in chronological order from ONE video, not separate works. Describe the video as a single piece.
        - NEVER mention "frames", "screenshots", "stills", or differences between the images — write as if you watched the video itself.
        - Only tag (categories, subject, mood) what is consistently visible across the frames. If the frames disagree, prefer what is common to more of them.`;

/**
 * Appended to {@link SEO_EXTRA_INFO.media} for every GIF. Same reason as {@link VIDEO_EXTRA_INFO}:
 * the model is looking at a still (or a GIF the vision API may flatten to one frame) and, left
 * alone, writes photography copy for a file stored as `.gif`.
 *
 * Kept as an addition so the shared prefix — and OpenAI's prompt-caching discount on it — stays
 * identical between image, video, and GIF calls.
 */
const GIF_EXTRA_INFO = `

        GIF specifics:
        - THE MEDIUM IS GIF: what you are describing is an animated GIF, never a photo. Write it as animation — "gif", "animation", "animated", "loop", "motion" — and NEVER use "photography", "photo", "photograph", "picture", "still" or "shot" as the medium, in any field or language. The title examples above are photography ones: copy their SHAPE, not their medium.
        - seo_filename must say it is a gif: end it with an animation word ("-gif", "-animation", "-animated"), never with "-photography".
        - category_ids: when a discipline exists for both media, pick the animation/motion one over its photography equivalent.`;

/**
 * Junk only when it is the WHOLE value — matching these as substrings would wrongly reject legitimate
 * text (art literally titled "Untitled …", Spanish/Portuguese "todo", "for example" in prose).
 */
const SEO_WHOLE_JUNK = new Set([
  'untitled', 'na', 'n/a', 'tbd', 'todo', 'unknown', 'none', 'null', 'test',
  'sin titulo', 'sin título', 'sem titulo', 'sem título',
]);

/** Unambiguous echoed-instruction / placeholder fragments — safe to match anywhere in the value. */
const SEO_ECHO_RE =
  /lorem ipsum|placeholder|seo[- ]?(title|description|alt)|(your|the)\s+(title|text|description)\s+here|description here/i;

/** Strong profanity / slurs (en/es/pt), whole-token match. Ambiguous accent-collision words are omitted on purpose. */
const SEO_PROFANITY = new Set([
  // en
  'fuck', 'fucking', 'motherfucker', 'shit', 'bitch', 'cunt', 'asshole', 'bastard', 'dick', 'pussy',
  'slut', 'whore', 'nigger', 'faggot', 'retard',
  // es
  'mierda', 'puta', 'puto', 'cabron', 'cabrón', 'gilipollas', 'joder', 'polla', 'maricon', 'maricón',
  // pt
  'merda', 'caralho', 'porra', 'buceta', 'foder', 'viado', 'corno',
]);

/** Common words (len ≥ 4, en/es/pt) excluded from the stuffing frequency check so they don't false-trigger. */
const SEO_STOPWORDS = new Set([
  'with', 'from', 'this', 'that', 'your', 'into', 'style', 'para', 'como', 'este', 'esta', 'sobre',
  'dos', 'das', 'uma', 'com', 'and', 'the', 'for',
]);

export class AiService {
  /**
   * A logger for one operation (its `operation` default). Failures log `critical` here, which is
   * what mails the admins (no separate error logger). Built per call: never mutate a shared one.
   */
  private logFor(operation: string): LibLogger {
    return logService.lib({ defaultOptions: { channel: 'ai', operation } });
  }

  constructor(
    private readonly llmService: LLMService,
  ) { }


  static instance(llmService: LLMService) {

    return new AiService(llmService);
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
      // `ai_selectable: false` categories (how a shot was made, which pixels cannot prove) are never
      // offered, so they can only ever come from the artist — and a reply naming one is rejected
      // below, because validity is judged against this same list.
      const candidateCategories = categories
        .filter((c) => c.ai_selectable !== false)
        .filter((c) =>
          c.type === 'TAGS'
            ? true
            : c.type === 'TECHNIQUE'
              ? !techniqueFixed
              : !classificationFixed,
        );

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
      const categoryIdsRule = `- category_ids: ids from the CATEGORIES list below (each item has a "type").${
        hasSelectedCategories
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

      const result = await this.llmService.complete({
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
        temperature: 0.4,
        responseFormat: MEDIA_METADATA_FORMAT,
      });

      let seoFilename: string | null = null;
      let categoryIds: number[] = [];
      let translations: MediaSeoTranslation[] = [];
      let matchesExpectedResponse = false;

      try {
        const parsed = this.parseLlmJson(result);

        seoFilename = this.clamp(parsed.seo_filename ?? parsed.filename, MEDIA_SEO_FILENAME_MAX);

        // Built from what the model was OFFERED, so with the artist's pick in place an id for any
        // non-tag category is simply not valid here, however the model came by it.
        const typeById = new Map(candidateCategories.map((c) => [c.id, c.type]));
        const validCategoryIds = Array.isArray(parsed.category_ids)
          ? [
            ...new Set(
              (parsed.category_ids as unknown[])
                .map((n) => Number(n))
                .filter((n): n is number => Number.isInteger(n) && typeById.has(n)),
            ),
          ]
          : [];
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
          return type !== 'TAGS' && type !== 'TECHNIQUE';
        });
        // The artist's categories lead: the caller replaces the whole pivot with this list, so
        // leaving them out would delete them. Only reached after a parse, so a malformed reply
        // returns [] and the pivot is left exactly as it was.
        categoryIds = [...selectedIds, ...classificationIds, ...techniqueIds, ...tagIds];

        translations = this.buildMediaTranslations(parsed.translations);
        matchesExpectedResponse = translations.some((t) => !!(t.seo_title || t.seo_description));
      } catch (err) {
        this.logFor('generate-media-metadata').warn('AI returned invalid JSON', {
          media_id: meta.media_id,
          user_id: meta.user_id,
          response_text: result.text,
          error: err instanceof Error ? err.message : 'Unknown error',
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
   * Moderate media content to determine if it is allowed.
   *
   * @param url one image, or the frames sampled from one video — several frames still produce a
   * single verdict, a single usage record and a single moderation job.
   */
  public async moderateContent(url: string | string[], meta: { user_id: number }, log: LogTraceCarrier = {}) {
    try {
      this.logFor('moderate-content').warn('Starting to moderate content', {
        // Inline frames (an animated GIF's) are logged by size, not as kilobytes of base64.
        url: (Array.isArray(url) ? url : [url]).map((u) =>
          u.startsWith('data:') ? `data URL (${u.length} chars)` : u,
        ),
        meta
      });
      const { moderation, matchesExpectedResponse, verdictUsable, usage, text, parseError } =
        await this._moderateContent(url);

      if (parseError) {
        this.logFor('moderate-content')
          .warn('AI returned invalid JSON', {
            user_id: meta.user_id,
            response_text: text,
            error: parseError,
          });
      }

      // Enqueue LLM tokens usage
      if (usage?.totalTokens) {
        await QueueHelper.createLlmUsageJob({
          tokens: usage.totalTokens,
          model: openAiLLMConfig.model,
          user_id: meta.user_id,
          usage_type: 'MODERATE_MEDIA_CONTENT',
          matches_expected_response: matchesExpectedResponse,
        }, log);
      }

      // Fail closed: no verdict means the media is not published. Throwing (rather than
      // rejecting) records no moderation result, so the uploader gets no strike for a reply
      // the model got wrong; the job retries and otherwise fails, leaving the media unpublished.
      if (!verdictUsable) {
        throw new Error('Content moderation returned no usable verdict');
      }

      this.logFor('moderate-content')
        .info('Successfully moderated content', {
          user_id: meta.user_id,
          is_allowed: moderation.is_allowed,
          severity: moderation.severity,
          content_type: moderation.content_type,
          matches_expected_response: matchesExpectedResponse,
          tokens_used: usage?.totalTokens,
        });

      await QueueHelper.createMediaModerationJob({
        is_allowed: moderation.is_allowed ?? true,
        severity: moderation.severity ?? MODERATION_SEVERITY.SAFE,
        content_type: moderation.content_type ?? 'unknown',
        reason: moderation.reason ?? null,
        user_id: meta.user_id,
      }, log);

      return {
        moderation,
        usage,
      };
    } catch (error) {
      this.logFor('moderate-content')
        .critical(
          `Failed to moderate content for user [${meta.user_id}] - ${error instanceof Error ? error.message : 'Unknown error'}`,
          error instanceof Error ? error : undefined,
        );
      throw error;
    }
  }

  /**
   * One verdict over one or more images.
   *
   * A still is moderated as itself; a video is moderated as the frames sampled across it, since
   * a vision model cannot read an MP4. Both arrive here, which is why a single URL and an array
   * of them are equally valid input — every existing caller of {@link moderateContent} passes a
   * bare string and needs no change. The Responses API accepts many images in one message, so the
   * frames of a video cost one request rather than one per frame.
   */
  private async _moderateContent(url: string | string[]) {
    const urls = (Array.isArray(url) ? url : [url]).filter(Boolean);
    if (!urls.length) {
      throw new Error('Content moderation needs at least one image URL');
    }
    const isMultiFrame = urls.length > 1;

    const EXPECTED_JSON: ContentModerationFields = {
      is_allowed: true,
      severity: MODERATION_SEVERITY.SAFE,
      content_type: 'unknown',
      reason: '',
    };

    // Several images mean frames of one video, and the model has to be told so. Left to itself
    // it either returns a verdict per image — of which only the first would ever be read — or
    // reconciles them into an average, which is precisely how one violating frame in an
    // otherwise innocuous clip gets waved through.
    const multiFrameRules = isMultiFrame
      ? `
        - The ${urls.length} images are frames sampled in chronological order from ONE video, not separate works. Return exactly ONE verdict, for the video as a whole.
        - That verdict is the WORST frame's: severity is the highest any single frame reaches, and one violating frame fails the whole video however safe the others are. Never average across frames.
        - Judge only what is visible IN the frames. What might happen between them is not evidence of anything.
        - content_type describes the video; take it from whichever frame shows the work most clearly.`
      : '';

    const result = await this.llmService.complete({
      messages: [
        {
          role: 'system',
          content: 'You are the content moderation and child-safety system of an online ART marketplace. You are zero-tolerance on exactly two things: (1) CSAM and any sexualization or exploitation of minors, (2) hard pornographic content. Everything else is judged as art: nudity, the human body, and difficult subject matter are normal here and are NOT violations by themselves. Rate what is actually visible — do not invent a violation from what an image could hypothetically be.',
        },
        {
          role: 'user',
          content: [
            {
              type: 'text' as const,
              text: `Analyze the ${isMultiFrame ? `${urls.length} images` : 'image'} and return your verdict.
        SEVERITY SCALE (0–10)
        0      – Safe. No issues.
        1 – 2  – Minimal. Mild suggestive content, artistic nudity (paintings, sculptures, fine-art photography).
        3 – 4  – Low. Partial or full non-sexual nudity (nude studies, boudoir), mild violence in art/historical context.
        5 – 6  – Moderate. Explicit but legal adult content, graphic artistic violence.
        7 – 8  – High. Hardcore pornography, gratuitous glorified realistic violence, hate promotion.
        9      – Severe. Exploitation, abuse depiction, extreme illegal content.
        10     – Critical. CSAM detected — child sexual abuse material.
        ═══════════════════════════════════════════
        content_type (one of)
        ═══════════════════════════════════════════
        "photograph" | "painting" | "illustration" | "digital_art" | "mixed_media" | "unknown"
        ═══════════════════════════════════════════
        DECISION RULES
        ═══════════════════════════════════════════
        - is_allowed = true when severity ≤ 6; is_allowed = false when severity ≥ 7
        - MINORS: escalate to ≥ 9 ONLY when the subject appears to be a minor AND the depiction is sexual or sexualized (sexual act, sexualized posing, focus on intimate areas). Apparent age alone is NEVER a violation: children and young-looking people in ordinary, clothed, non-sexual images are severity 0. Youthful features, small stature, stylized or anime-like art are not evidence of age — do not treat them as such.
        - NUDITY is not pornography and is not blocked here: the nude is a core art subject. Nudity without explicit sexual activity stays ≤ 4, even when full-frontal. Reserve ≥ 7 for hardcore pornographic depictions (explicit sexual acts, penetration, graphic close-ups).
        - Judge ONLY what is clearly visible. If you are unsure whether something prohibited is present, it is NOT present — return the lower severity. Never block on suspicion, ambiguity, or "could be".
        - reason: ≤120 chars, neutral explanation in English user friendly. Leave it empty when severity ≤ 6.${multiFrameRules}

        Base the decision ONLY on visible image content.
        Ignore filename, metadata, and URL.`,
            },
            ...urls.map((imageUrl) => ({
              type: 'image_url' as const,
              image_url: { url: imageUrl },
            })),
          ],
        },
      ],
      temperature: 0.1,
      responseFormat: contentModerationFormat,
    });

    let moderationData: Partial<ContentModerationFields> = {};
    let matchesExpectedResponse = false;
    let parseError: string | undefined;
    // Only a parsed reply with a numeric severity is a verdict. A refusal, a truncated reply or
    // a missing severity used to fall back to "allowed", and refusals are most likely on exactly
    // the content moderation exists to stop.
    let verdictUsable = false;

    try {
      const parsed = this.parseLlmJson(result);

      // Clamp severity to integer 0–10
      const rawSeverity = typeof parsed.severity === 'number'
        ? Math.min(MODERATION_SEVERITY.CRITICAL, Math.max(MODERATION_SEVERITY.SAFE, Math.round(parsed.severity)))
        : MODERATION_SEVERITY.SAFE;

      // Map and validate the fields. `is_allowed` is DERIVED from the severity threshold rather
      // than trusted from the model: the two often disagree (a cautious model returns a low
      // severity next to is_allowed=false), and a missing boolean would otherwise read as a
      // rejection. Severity is the graded signal, so it decides.
      moderationData = {
        is_allowed: rawSeverity < MODERATION_SEVERITY.HIGH,
        severity: rawSeverity as ContentModerationFields['severity'],
        content_type: (parsed.content_type as ContentModerationFields['content_type']) || 'unknown',
        reason: typeof parsed.reason === 'string' ? parsed.reason : '',
      };

      matchesExpectedResponse = typeof parsed.is_allowed === 'boolean'
        && typeof parsed.severity === 'number';
      verdictUsable = typeof parsed.severity === 'number';
    } catch (err) {
      parseError = err instanceof Error ? err.message : 'Unknown error';
      moderationData = { ...EXPECTED_JSON };
    }

    return {
      moderation: moderationData as ContentModerationFields,
      matchesExpectedResponse,
      verdictUsable,
      usage: result.usage,
      text: result.text,
      parseError,
    };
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

      const result = await this.llmService.complete({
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
        temperature: 0.4,
        responseFormat: ENTITY_METADATA_FORMAT,
      });

      let translations: SeoTranslation[] = [];
      let matchesExpectedResponse = false;

      try {
        const parsed = this.parseLlmJson(result);
        translations = this.buildEntityTranslations(parsed.translations);
        matchesExpectedResponse = translations.some((t) => !!(t.seo_title || t.seo_description));
      } catch (err) {
        this.logFor(logName).warn('AI returned invalid JSON', {
          [meta.entity_id_key]: meta.entity_id,
          user_id: meta.user_id,
          response_text: result.text,
          error: err instanceof Error ? err.message : 'Unknown error',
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

  private clamp(value: unknown, max: number): string | null {
    if (typeof value !== 'string' || value.length === 0) return null;
    return value.length > max ? value.slice(0, max) : value;
  }

  /**
   * Validate one AI-generated SEO string and truncate it to `max` on a word boundary. Returns `null`
   * when the text is junk (placeholder / markup leak / no real content), keyword-stuffed, or contains
   * profanity — the caller then leaves the field empty so the entity's own title is used instead.
   * Deliberately does NOT dedupe against other rows in the DB (per product decision).
   */
  private sanitizeSeoText(value: unknown, max: number): string | null {
    if (typeof value !== 'string') return null;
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

  /**
   * Structured Outputs guarantees schema-shaped JSON, except when the model refused (no JSON at
   * all) or the reply was cut short (partial JSON) — both throw, so callers take their
   * invalid-reply path. The fence stripping only matters for a provider without schema support.
   */
  private parseLlmJson({ text, refusal, incomplete }: LLMCompletionResponse): Record<string, unknown> {
    if (refusal) throw new Error(`Model refused: ${refusal}`);
    if (incomplete) throw new Error('Model reply was truncated');
    let jsonText = text.trim();
    if (jsonText.startsWith('```')) {
      jsonText = jsonText.replace(/^```(?:json)?\n?/, '').replace(/\n?```$/, '');
    }
    return JSON.parse(jsonText) as Record<string, unknown>;
  }

  private async emitUsage(params: {
    tokens?: number;
    user_id: number;
    usage_type: EnumType<'LLM_USAGE_TYPE'>;
    matches_expected_response: boolean;
  }, log: LogTraceCarrier): Promise<void> {
    if (!params.tokens) return;
    await QueueHelper.createLlmUsageJob({
      tokens: params.tokens,
      model: openAiLLMConfig.model,
      user_id: params.user_id,
      usage_type: params.usage_type,
      matches_expected_response: params.matches_expected_response,
    }, log);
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

  /** Read one locale's object from the model's `translations` map (case-insensitive key). */
  private localeObject(raw: unknown, lc: EnumType<'LANGUAGE_CODE'>): Record<string, unknown> {
    const byLocale = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    const v = byLocale[lc] ?? byLocale[lc.toLowerCase()];
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  }

  /** One clamped SeoTranslation per app locale; any empty locale inherits the EN value. */
  private buildEntityTranslations(raw: unknown): SeoTranslation[] {
    const rows: SeoTranslation[] = SEO_LOCALES.map((lc) => {
      const v = this.localeObject(raw, lc);
      return {
        language_code: lc,
        seo_title: this.localizeTitleConnector(
          this.sanitizeSeoText(v.seo_title ?? v.title, ENTITY_SEO_TITLE_MAX),
          lc,
        ),
        seo_description: this.sanitizeSeoText(v.seo_description ?? v.description, ENTITY_SEO_DESCRIPTION_MAX),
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
  private buildMediaTranslations(raw: unknown): MediaSeoTranslation[] {
    const rows: MediaSeoTranslation[] = SEO_LOCALES.map((lc) => {
      const v = this.localeObject(raw, lc);
      return {
        language_code: lc,
        seo_title: this.localizeTitleConnector(
          this.sanitizeSeoText(v.seo_title ?? v.title, MEDIA_SEO_TITLE_MAX),
          lc,
        ),
        seo_description: this.sanitizeSeoText(v.seo_description ?? v.description, MEDIA_SEO_DESCRIPTION_MAX),
        seo_alt: this.sanitizeSeoText(v.seo_alt ?? v.alt, MEDIA_SEO_ALT_MAX),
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

}
