import { Processor } from '@nestjs/bullmq';
import { AiSeoService } from '@repo/ai/services/ai-seo-service';
import { ENUMS, type EnumType } from '@repo/common-lib/constants/enums';
import {
  EDITOR_ASSETS_QUEUE,
  JOB_GENERATE_EDITOR_ASSET_ALT_TEXT,
} from '@repo/common-lib/constants/queues';
import type { GenerateEditorAssetAltTextJobInput } from '@repo/common-lib/types/editor-asset';
import { Job } from 'bullmq';
import { GlobalProcessor } from 'src/common/processors/global.processor';
import {
  apiTraceCarrier,
  RequestService,
  type ApiLogger,
} from 'src/common/services/request.service';
import { EditorAssetsRepository } from './editor-assets.repository';
import { EditorAssetsService } from './editor-assets.service';

/**
 * Generates localized accessibility alt text for newly confirmed `editor_assets` rows and stores
 * them in `editor_asset_seo_translations`. AI/DB failures propagate so BullMQ retries them;
 * missing or deleted-in-flight assets skip cleanly.
 */
@Processor(EDITOR_ASSETS_QUEUE)
export class EditorAssetProcessor extends GlobalProcessor {
  private readonly logger: ApiLogger;

  constructor(
    private readonly editorAssetsRepository: EditorAssetsRepository,
    private readonly editorAssetsService: EditorAssetsService,
    private readonly aiSeoService: AiSeoService,
    private readonly requestService: RequestService,
  ) {
    super();
    this.logger = this.requestService.log('editor-assets', {
      operation: 'generate-editor-asset-alt-text',
    });
  }

  async process(job: Job): Promise<unknown> {
    switch (job.name) {
      case JOB_GENERATE_EDITOR_ASSET_ALT_TEXT:
        return await this.generateAltText(job.data as GenerateEditorAssetAltTextJobInput);
      default:
        throw new Error(`Job name "${job.name}" not recognized`);
    }
  }

  private async generateAltText({
    editor_asset_id,
    user_id,
  }: GenerateEditorAssetAltTextJobInput) {
    const asset = await this.editorAssetsRepository.findById(editor_asset_id);
    if (!asset) {
      this.logger.warn('Editor asset not found, skipping alt text generation', {
        editor_asset_id,
        user_id,
      });
      return { skipped: 'not-found' };
    }

    const url = await this.editorAssetsService.resolveUrl(asset.path);
    if (!url) {
      this.logger.warn('Editor asset URL could not be resolved, skipping alt text generation', {
        editor_asset_id,
        user_id,
      });
      return { skipped: 'empty-url' };
    }

    const { translations } = await this.aiSeoService.generateImageAltText(
      url,
      ENUMS.LANGUAGE_CODE,
      { editor_asset_id, user_id },
      apiTraceCarrier(),
    );

    const usable = translations.filter(
      (t): t is { lang: EnumType<'LANGUAGE_CODE'>; alt_text: string } => Boolean(t.alt_text),
    );
    if (!usable.length) {
      this.logger.warn('No usable alt text translations generated', {
        editor_asset_id,
        user_id,
      });
      return { skipped: 'no-translations' };
    }

    try {
      await this.editorAssetsRepository.upsertSeoTranslations(editor_asset_id, usable);
    } catch (error) {
      const pgCode =
        (error as { code?: string; cause?: { code?: string } })?.code ??
        (error as { cause?: { code?: string } })?.cause?.code;
      if (pgCode === '23503') {
        this.logger.warn('Editor asset deleted before alt text save, skipping', {
          editor_asset_id,
          user_id,
        });
        return { skipped: 'deleted-in-flight' };
      }
      throw error;
    }

    this.logger.success('Editor asset alt text translations saved', {
      editor_asset_id,
      user_id,
      count: usable.length,
    });
    return { saved: usable.length };
  }
}
