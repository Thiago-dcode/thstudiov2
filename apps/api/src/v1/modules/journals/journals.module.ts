import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { AuthCoreModule } from '../auth/auth-core.module';
import { CategoriesModule } from '../categories/categories.module';
import { JournalAssetsModule } from '../journal-assets/journal-assets.module';
import { UserRepository } from '../users/users.repository';
import { JournalsController } from './journals.controller';
import { JournalsRepository } from './journals.repository';
import { JournalsService } from './journals.service';
import { UserJournalsController } from './user-journals.controller';

@Module({
  imports: [AuthCoreModule, AiModule, CategoriesModule, JournalAssetsModule],
  controllers: [JournalsController, UserJournalsController],
  providers: [JournalsService, JournalsRepository, UserRepository],
  exports: [JournalsService, JournalsRepository],
})
export class JournalsModule {}
