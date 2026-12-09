import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { USER_NOTIFICATIONS_QUEUE } from '@repo/common-lib/constants/queues';
import { UserNotificationsController } from './user-notifications.controller';
import { UserNotificationsProcessor } from './user-notifications.processor';
import { UserNotificationsRepository } from './user-notifications.repository';
import { UserNotificationsService } from './user-notifications.service';
import { UserNotificationsGateway } from './user-notifications.gateway';
import { AuthCoreModule } from '../auth/auth-core.module';
import { MediaModule } from '../media/media.module';
import { UserContactsModule } from '../user-contacts/user-contacts.module';
import { BatchMediaUpdatesModule } from '../batch-media-updates/batch-media-updates.module';

@Module({
  imports: [
    AuthCoreModule,
    // The entities notifications point at: their repositories back the card payloads.
    MediaModule,
    UserContactsModule,
    // The batch rows that `BATCH_MEDIA_UPDATE` notifications read their payload from.
    BatchMediaUpdatesModule,
    BullModule.registerQueue({ name: USER_NOTIFICATIONS_QUEUE }),
  ],
  controllers: [UserNotificationsController],
  providers: [
    UserNotificationsRepository,
    UserNotificationsService,
    UserNotificationsProcessor,
    UserNotificationsGateway,
  ],
  exports: [UserNotificationsService],
})
export class UserNotificationsModule { }
