import { Injectable } from '@nestjs/common';
import {
  JOB_CREATE_OR_UPDATE_USER_NOTIFICATION,
} from '@repo/common-lib/constants/queues';
import type {
  CreateUserNotificationInput,
  UserNotificationRow,
} from '@repo/common-lib/types/user-notification';
import { QueueConsumer } from 'src/common/messaging/queue-consumer';
import { userNotificationsQueue, type UserNotificationsJobs } from '@repo/messaging/queues';
import type { JobHandlers } from '@repo/messaging/services/message-service';
import { UserNotificationsRepository } from './user-notifications.repository';
import { UserNotificationsService } from './user-notifications.service';
import { UserNotificationsGateway } from './user-notifications.gateway';
import { RequestService } from 'src/common/services/request.service';
import { withMediaNotificationSerialization } from 'src/common/utils/media-notification-serialization';

@Injectable()
export class UserNotificationsProcessor extends QueueConsumer<UserNotificationsJobs> {
  readonly queue = userNotificationsQueue;
  constructor(
    private readonly userNotificationsRepository: UserNotificationsRepository,
    private readonly userNotificationsService: UserNotificationsService,
    private readonly userNotificationGateway: UserNotificationsGateway,
    private readonly requestService: RequestService,
  ) {
    super();
  }

  readonly handlers: JobHandlers<UserNotificationsJobs> = {
    [JOB_CREATE_OR_UPDATE_USER_NOTIFICATION]: (job) => this.createOrUpdateUserNotification(job.payload),
  };

  private async createOrUpdateUserNotification(data: CreateUserNotificationInput) {
    const log = this.requestService.log('user-notifications', {
      operation: JOB_CREATE_OR_UPDATE_USER_NOTIFICATION,
    });
    const persistAndDeliver = () =>
      this.persistAndDeliverNotification(data, log);

    if (data.type === 'CREATE_UPDATE_MEDIA') {
      return withMediaNotificationSerialization(persistAndDeliver);
    }
    return persistAndDeliver();
  }

  private async persistAndDeliverNotification(
    data: CreateUserNotificationInput,
    log: ReturnType<RequestService['log']>,
  ) {
    // The producer may have checked a live media row, then enqueue after DELETE commits. The
    // shared serialization lock orders the consumer check, persistence and delivery with the
    // request-side tombstone mark.
    if (await this.skipTombstonedMediaUpdate(data, log)) return null;

    let userNotification = await this.userNotificationsRepository.findByTypeAndEntityId(
      data.type,
      data.entity_id,
    );

    if (userNotification) {
      if (await this.skipTombstonedMediaUpdate(data, log)) return null;
      userNotification = await this.userNotificationsRepository.updateById(
        userNotification.id,
        {
          user_id: data.user_id,
          read_at: data.read_at,
        },
      );
      // The entity is what triggered this rewrite, so its cached preview is now stale.
      await this.userNotificationsService.invalidatePayload(
        userNotification.id,
      );
      log.info('User notification updated', {
        step: 'persist',
        notification_id: userNotification.id,
        user_id: data.user_id,
        type: data.type,
        entity_id: data.entity_id,
      });
      await this.notifyUser(userNotification, log);
      return userNotification;
    }

    if (await this.skipTombstonedMediaUpdate(data, log)) return null;
    userNotification = await this.userNotificationsRepository.create(data);
    log.info('User notification created', {
      step: 'persist',
      notification_id: userNotification.id,
      user_id: data.user_id,
      type: data.type,
      entity_id: data.entity_id,
    });
    await this.notifyUser(userNotification, log);
    return userNotification;
  }

  private async skipTombstonedMediaUpdate(
    data: CreateUserNotificationInput,
    log: ReturnType<RequestService['log']>,
  ): Promise<boolean> {
    if (
      data.type !== 'CREATE_UPDATE_MEDIA' ||
      !(await this.userNotificationsService.isMediaTombstoned(data.entity_id))
    ) return false;

    log.info('Media update notification skipped for a tombstone', {
      step: 'before-persist',
      user_id: data.user_id,
      media_id: data.entity_id,
    });
    return true;
  }

  /**
   * Pushes the notification with its entity payload attached, so a live card renders the same
   * content it would after a reload instead of waiting for a refetch.
   */
  private async notifyUser(
    row: UserNotificationRow,
    log: ReturnType<RequestService['log']>,
  ): Promise<void> {
    // A mark may commit after persistence but before the socket payload is signed/emitted.
    if (
      row.type === 'CREATE_UPDATE_MEDIA' &&
      (await this.userNotificationsService.isMediaTombstoned(row.entity_id))
    ) {
      log.info('Media update notification delivery skipped for a tombstone', {
        step: 'before-delivery',
        user_id: row.user_id,
        media_id: row.entity_id,
      });
      return;
    }
    const [userNotification] = await this.userNotificationsService.getPayload([
      row,
    ]);
    await this.userNotificationGateway.notifyUser(userNotification);
    log.info('User notification delivered', {
      step: 'deliver',
      notification_id: row.id,
      user_id: row.user_id,
      type: row.type,
      entity_id: row.entity_id,
    });
  }
}
