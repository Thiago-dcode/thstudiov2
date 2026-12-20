import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { EDITOR_ASSETS_QUEUE } from '@repo/common-lib/constants/queues';
import { AiModule } from '../ai/ai.module';
import { EditorAssetProcessor } from './editor-asset.processor';
import { EditorAssetsRepository } from './editor-assets.repository';
import { EditorAssetsService } from './editor-assets.service';

/**
 * Generic rich-text editor assets: no controller, no routes, no context knowledge. Context modules
 * (`JournalAssetsModule`) import it and expose their own routes. `ServicesModule` (TempUploadService,
 * Helpers, RequestService) is global, so it is not imported here.
 */
@Module({
  imports: [AiModule, BullModule.registerQueue({ name: EDITOR_ASSETS_QUEUE })],
  providers: [EditorAssetsService, EditorAssetsRepository, EditorAssetProcessor],
  exports: [EditorAssetsService],
})
export class EditorAssetsModule {}
