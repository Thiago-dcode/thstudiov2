import { Module } from '@nestjs/common';
import { EditorAssetsModule } from '../editor-assets/editor-assets.module';
import { JournalsRepository } from '../journals/journals.repository';
import { UserRepository } from '../users/users.repository';
import { JournalAssetsController } from './journal-assets.controller';
import { JournalAssetsRepository } from './journal-assets.repository';
import { JournalAssetsService } from './journal-assets.service';

/**
 * Journal body images: the `journal_assets` pivot and the journal-scoped routes. Builds on the
 * generic `EditorAssetsModule`; reads journals through `JournalsRepository` directly and never
 * imports `JournalsModule`, which imports this one. Import direction (no cycle):
 * `JournalsModule -> JournalAssetsModule -> EditorAssetsModule`.
 */
@Module({
  imports: [EditorAssetsModule],
  controllers: [JournalAssetsController],
  providers: [JournalAssetsService, JournalAssetsRepository, JournalsRepository, UserRepository],
  exports: [JournalAssetsService],
})
export class JournalAssetsModule {}
