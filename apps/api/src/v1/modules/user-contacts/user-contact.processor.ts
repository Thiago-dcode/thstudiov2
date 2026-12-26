import { Injectable } from '@nestjs/common';
import { UserContactsRepository } from './user-contacts.repository';
import { JobDispatcher } from '@repo/messaging/job-dispatcher';
import { CreateUserContactInput } from '@repo/common-lib/types/user-contact';
import {
  JOB_CREATE_USER_CONTACT,
} from '@repo/common-lib/constants/queues';
import { UserService } from '../users/users.service';
import { MailService } from '@repo/backend-lib/services/mail-service';
import { NewContactMail } from './mails/new-contact.mail';
import { QueueConsumer } from 'src/common/messaging/queue-consumer';
import { userContactsQueue, type UserContactsJobs } from '@repo/messaging/queues';
import type { JobHandlers } from '@repo/messaging/services/message-service';
import { apiLogger, apiTraceCarrier } from 'src/common/services/request.service';

@Injectable()
export class UserContactProcessor extends QueueConsumer<UserContactsJobs> {
  readonly queue = userContactsQueue;
  constructor(
    private readonly userContactsRepository: UserContactsRepository,
    private readonly userService: UserService,
    private readonly mailService: MailService,
    private readonly newContactMail: NewContactMail,
  ) {
    super();
  }

  // ==================== JOB PROCESSOR ====================

  readonly handlers: JobHandlers<UserContactsJobs> = {
    [JOB_CREATE_USER_CONTACT]: (job) => this.createUserContact(job.payload),
  };

  // ==================== JOB HANDLERS ====================

  private async createUserContact(data: CreateUserContactInput) {
    const log = apiLogger('user-contacts', { operation: 'create-user-contact' });
    try {

      log.info(`Creating user contact: ${data.contact_email} -> ${data.user_id}`,);
      // 1. Create contact in DB
      const contact = await this.userContactsRepository.create(data);

      log.info(`User contact created`,contact);


      const artist = await this.userService.findOneCompacted(data.user_id);
      if (artist) {
        await this.mailService.sendAsync(
          this.newContactMail.setData(artist, data, artist.language),
          undefined,
          apiTraceCarrier(),
        );

        log.info(`Enqueing user notification`);

        await JobDispatcher.createOrUpdateUserNotificationJob({
          type: 'NEW_CONTACT',
          user_id: contact.user_id,
          entity_id: contact.id,
          read_at: null,
        }, apiTraceCarrier());
      } else {
        log.warn(`Artist with ID ${data.user_id} not found, skipping email.`);
      }

      log.info(
        `User contact created: ${data.contact_email} -> ${data.user_id}`,
        {
          user_id: data.user_id,
          contact_email: data.contact_email,
        },
      );

      return contact;
    } catch (error) {
      log.error(
        `Failed to create user contact: ${data.contact_email} - ${error instanceof Error ? error.message : 'Unknown error'}`,
        error,
      );
      throw error;
    }
  }
}
