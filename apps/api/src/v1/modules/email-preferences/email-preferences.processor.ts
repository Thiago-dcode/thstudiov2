import { Injectable } from '@nestjs/common';
import { QueueConsumer } from 'src/common/messaging/queue-consumer';
import { JOB_UPSERT_EMAIL_PREFERENCE_BY_EMAIL } from '@repo/common-lib/constants/queues';
import { emailPreferencesQueue, type EmailPreferencesJobs } from '@repo/messaging/queues';
import type { JobHandlers } from '@repo/messaging/services/message-service';
import { EmailPreferencesService } from './email-preferences.service';

@Injectable()
export class EmailPreferencesProcessor extends QueueConsumer<EmailPreferencesJobs> {
  readonly queue = emailPreferencesQueue;

  constructor(
    private readonly emailPreferencesService: EmailPreferencesService,
  ) {
    super();
  }

  readonly handlers: JobHandlers<EmailPreferencesJobs> = {
    [JOB_UPSERT_EMAIL_PREFERENCE_BY_EMAIL]: async (job) =>
      await this.emailPreferencesService.createOrUpdateByEmail(job.payload),
  };
}
