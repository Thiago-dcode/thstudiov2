import { Module } from '@nestjs/common';
import { EmailPreferencesRepository } from './email-preferences.repository';
import { EmailPreferencesService } from './email-preferences.service';
import { EmailPreferencesProcessor } from './email-preferences.processor';
import { EmailPreferencesController } from './email-preferences.controller';

@Module({
  providers: [
    EmailPreferencesRepository,
    EmailPreferencesService,
    EmailPreferencesProcessor,
  ],
  controllers: [EmailPreferencesController],
  exports: [EmailPreferencesService],
})
export class EmailPreferencesModule { }
