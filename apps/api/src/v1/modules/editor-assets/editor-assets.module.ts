import { Module } from '@nestjs/common';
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
  imports: [AiModule],
  providers: [EditorAssetsService, EditorAssetsRepository, EditorAssetProcessor],
  exports: [EditorAssetsService],
})
export class EditorAssetsModule {}
