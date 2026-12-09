import { Injectable, NotFoundException } from '@nestjs/common';
import {
  CACHE_KEY_USER_NOTIFICATION_PAYLOAD,
  USER_NOTIFICATION_PAYLOAD_CACHE_TTL,
} from '@repo/common-lib/constants/cache';
import type { EnumType } from '@repo/common-lib/constants/enums';
import { CACHEABLE_MEDIA_STATUSES } from '@repo/common-lib/constants/user-notification';
import type { UserContactSchema } from '@repo/common-lib/schemas/user-contact';
import type { Media } from '@repo/common-lib/types/media';
import type {
  CreateUserNotificationInput,
  NewContactNotificationPayload,
  UserNotification,
  UserNotificationRow,
} from '@repo/common-lib/types/user-notification';
import { Helpers } from 'src/common/services/helpers.service';
import { withMediaNotificationSerialization } from 'src/common/utils/media-notification-serialization';
import { MediaRepository } from '../media/media.repository';
import { UserContactsRepository } from '../user-contacts/user-contacts.repository';
import { IndexUserNotificationRequest } from './requests/index-user-notification.request';
import { UserNotificationsRepository } from './user-notifications.repository';
import { BatchMediaUpdatesService } from '../batch-media-updates/batch-media-updates.service';
import type { BatchMediaUpdateForPayload } from '../batch-media-updates/batch-media-updates.service';

/** The entities a batch of notifications points at, read once per `getPayload` call. */
type PayloadSources = {
  contacts: Map<number, UserContactSchema>;
  media: Map<number, Media>;
  batchUpdates: Map<number, BatchMediaUpdateForPayload>;
};

/**
 * Which table each notification's `entity_id` refers to. Exhaustive over `NOTIFICATION_TYPE`, so a
 * new value has to say where its entity is read from before this compiles.
 */
const ENTITY_SOURCE: Record<
  EnumType<'NOTIFICATION_TYPE'>,
  keyof PayloadSources | null
> = {
  NEW_CONTACT: 'contacts',
  CREATE_UPDATE_MEDIA: 'media',
  GENERATE_MEDIA_METADATA: 'media',
  FAILED_GENERATE_MEDIA_METADATA: 'media',
  DELETE_MEDIA: null,
  BATCH_MEDIA_UPDATE: 'batchUpdates',
};

const isMediaPayloadNotification = (
  type: EnumType<'NOTIFICATION_TYPE'>,
): type is
  | 'CREATE_UPDATE_MEDIA'
  | 'GENERATE_MEDIA_METADATA'
  | 'FAILED_GENERATE_MEDIA_METADATA' =>
  type === 'CREATE_UPDATE_MEDIA' ||
  type === 'GENERATE_MEDIA_METADATA' ||
  type === 'FAILED_GENERATE_MEDIA_METADATA';

/**
 * A contact is the one entity that does not travel whole: its message body is the bulk of the
 * row and a card never shows it, so only the header goes into the payload.
 */
const toContactPayload = (
  contact: UserContactSchema,
): NewContactNotificationPayload => ({
  id: contact.id,
  contact_name: contact.contact_name,
  contact_email: contact.contact_email,
  subject: contact.subject,
});

@Injectable()
export class UserNotificationsService {
  constructor(
    private readonly userNotificationsRepository: UserNotificationsRepository,
    private readonly userContactsRepository: UserContactsRepository,
    private readonly mediaRepository: MediaRepository,
    private readonly helpers: Helpers,
    private readonly batchMediaUpdatesService: BatchMediaUpdatesService,
  ) {}

  async create(data: CreateUserNotificationInput): Promise<UserNotificationRow> {
    return this.userNotificationsRepository.create(data);
  }

  /** Missing media and tombstones are both unavailable for update-notification delivery. */
  async isMediaTombstoned(mediaId: number): Promise<boolean> {
    const media = await this.mediaRepository.findDeletionRecordById(mediaId);
    return !media || media.requested_to_delete_at != null;
  }

  async getAll(
    userId: number,
    filters: IndexUserNotificationRequest,
  ): Promise<UserNotification[]> {
    const rows = await this.userNotificationsRepository.getAll(userId, filters);
    return this.getPayload(rows);
  }

  async getOne(id: number, userId: number): Promise<UserNotification> {
    const notification = await this.userNotificationsRepository.getOne(id);
    if (!notification || notification.user_id !== userId) {
      throw new NotFoundException(`User notification with ID ${id} not found`);
    }
    const [withPayload] = await this.getPayload([notification]);
    return withPayload;
  }

  /**
   * Stamps `read_at` at the moment the notification is opened. Idempotent: one that is already
   * read comes back untouched, because every write bumps `updated_at` - the timestamp the card
   * shows - so re-opening a notification must not keep moving it.
   */
  async markAsRead(id: number, userId: number): Promise<UserNotification> {
    // Also the ownership check: `getOne` throws for a notification that is not this user's.
    const notification = await this.getOne(id, userId);
    if (notification.read_at) return notification;

    const row = await this.userNotificationsRepository.updateById(id, {
      read_at: new Date(),
    });
    // The payload describes the entity, which reading did not touch, so the cache still holds.
    return Object.assign(notification, row);
  }

  /**
   * Marks a caller-supplied list as read in one statement, and returns those notifications with
   * their payloads attached so the client can write them straight back into its list.
   *
   * Deliberately not a "mark everything" operation: the ids come from what the user was actually
   * shown, so a notification that arrived between render and click stays unread.
   *
   * No `NotFoundException` for unknown or foreign ids — the write is scoped to `userId` in SQL, so
   * they match nothing and are absent from the result. Reporting them would confirm that an id
   * exists for another user.
   */
  async markManyAsRead(
    ids: number[],
    userId: number,
  ): Promise<UserNotification[]> {
    const uniqueIds = [...new Set(ids)];
    if (!uniqueIds.length) return [];

    const rows = await this.userNotificationsRepository.markManyAsRead(
      uniqueIds,
      userId,
      new Date(),
    );
    // Reading did not touch the entities, so the cached payloads still hold; `getPayload`
    // overwrites `read_at`/`updated_at` from the rows we just wrote.
    return this.getPayload(rows);
  }

  /**
   * Attaches each row's entity payload, cached per notification for
   * `USER_NOTIFICATION_PAYLOAD_CACHE_TTL` and dropped by `invalidatePayload` whenever the
   * notification is rewritten. Entities missing from the cache are resolved in one query per
   * table, so a page of notifications never turns into a query per row.
   */
  async getPayload(rows: UserNotificationRow[]): Promise<UserNotification[]> {
    if (!rows.length) return [];

    if (rows.some((row) => isMediaPayloadNotification(row.type))) {
      return withMediaNotificationSerialization(() => this.buildPayloads(rows));
    }
    return this.buildPayloads(rows);
  }

  private async buildPayloads(
    rows: UserNotificationRow[],
  ): Promise<UserNotification[]> {
    // Resolved at most once per call, and only if some row misses the cache: a fully cached page
    // reads no table at all.
    let sources: Promise<PayloadSources> | null = null;
    const resolveSources = () => (sources ??= this.loadSources(rows));

    return await Promise.all(
      rows.map(async (row) => {
        // A batch that is still loading (or past the stale cut-off) describes only this instant, so
        // it is never kept in the cache, whatever it reads as now.
        let pendingBatch = false;
        const cached = await this.helpers.cacheRemember<UserNotification>(
          CACHE_KEY_USER_NOTIFICATION_PAYLOAD(row.id),
          async () => {
            const sources = await resolveSources();
            pendingBatch = row.type === 'BATCH_MEDIA_UPDATE' && sources.batchUpdates.get(row.entity_id)?.loading === true;
            return this.build(row, sources);
          },
          { ttl: USER_NOTIFICATION_PAYLOAD_CACHE_TTL },
        );

        // A payload for an entity that is still being processed only describes this instant, so
        // the key is dropped again and the next read rebuilds it - otherwise a media that finished
        // uploading a second later would keep reporting `UPLOADING` for the whole TTL.
        if (pendingBatch || (row.type !== 'BATCH_MEDIA_UPDATE' && !this.isCacheable(cached))) {
          await this.invalidatePayload(row.id);
        }

        // Only the payload is meant to be cached: `read_at` and `updated_at` are overwritten with
        // the row we just read, which also repairs the `Date`s that JSON round-tripping flattened
        // into strings. A media payload keeps its own dates as strings, which is what a client
        // would have received anyway - responses and socket frames are JSON either way.
        // Check deletion state after the cache read and under the same serialization lock as
        // marks. A stale payload must never mint a fresh signature after deletion.
        const notification = Object.assign(cached, row);
        if (
          isMediaPayloadNotification(notification.type) &&
          (await this.isMediaTombstoned(notification.entity_id))
        ) {
          notification.payload = null;
          await this.invalidatePayload(row.id);
          return notification;
        }
        await this.attachMediaAssets(notification);
        return notification;
      }),
    );
  }

  /**
   * Turns a media payload's storage keys into signed URLs. Cached payloads keep the keys so a
   * week-old card does not serve an hour-old signature; a contact payload is left untouched.
   */
  private async attachMediaAssets(
    notification: UserNotification,
  ): Promise<void> {
    if (
      notification.type !== 'CREATE_UPDATE_MEDIA' &&
      notification.type !== 'GENERATE_MEDIA_METADATA' &&
      notification.type !== 'FAILED_GENERATE_MEDIA_METADATA'
    ) {
      return;
    }
    const { payload } = notification;
    if (!payload) return;

    const [thumbnail, url] = await Promise.all([
      this.helpers.getAsset(payload.thumbnail),
      this.helpers.getAsset(payload.url),
    ]);
    payload.thumbnail = thumbnail;
    payload.url = url;
  }

  /** Drops a notification's cached payload so the next read rebuilds it from its entity. */
  async invalidatePayload(notificationId: number): Promise<void> {
    await this.helpers.deleteCached(
      CACHE_KEY_USER_NOTIFICATION_PAYLOAD(notificationId),
    );
  }

  private build(
    row: UserNotificationRow,
    { contacts, media, batchUpdates }: PayloadSources,
  ): UserNotification {
    switch (row.type) {
      case 'NEW_CONTACT': {
        // Null payload: the entity was deleted after the notification was written.
        const contact = contacts.get(row.entity_id);
        return {
          ...row,
          type: row.type,
          payload: contact ? toContactPayload(contact) : null,
        };
      }
      case 'CREATE_UPDATE_MEDIA':
      case 'GENERATE_MEDIA_METADATA':
      case 'FAILED_GENERATE_MEDIA_METADATA':
        return {
          ...row,
          type: row.type,
          payload: media.get(row.entity_id) ?? null,
        };
      case 'DELETE_MEDIA':
        // Never null: the row is written with the deleted media id.
        return {
          ...row,
          type: row.type,
          payload: { id: row.entity_id },
        };
      case 'BATCH_MEDIA_UPDATE': {
        // Read from the batch row on every build, so a `loading` notification shows its live state.
        // Null when the batch row is gone.
        const batch = batchUpdates.get(row.entity_id);
        return {
          ...row,
          type: row.type,
          payload: batch
            ? {
                action: batch.action,
                folderName: batch.folder_name,
                quantity: batch.count,
                status: batch.status,
                error_message: batch.status === 'error' ? batch.error_message : null,
              }
            : null,
        };
      }
      default: {
        // Exhaustive: a new `NOTIFICATION_TYPE` has to be given a payload above before it compiles.
        const unsupported: never = row.type;
        throw new Error(
          `No payload defined for notification type "${String(unsupported)}"`,
        );
      }
    }
  }

  private async loadSources(
    rows: UserNotificationRow[],
  ): Promise<PayloadSources> {
    const ids: Record<keyof PayloadSources, Set<number>> = {
      contacts: new Set(),
      media: new Set(),
      batchUpdates: new Set(),
    };
    for (const row of rows) {
      const source = ENTITY_SOURCE[row.type];
      if (source) ids[source].add(row.entity_id);
    }

    // `findManyByIds` short-circuits on an empty list, so a page of one kind hits one table.
    const [contacts, media, batchUpdates] = await Promise.all([
      this.userContactsRepository.findManyByIds([...ids.contacts]),
      this.mediaRepository.findManyByIds([...ids.media]),
      ids.batchUpdates.size
        ? this.batchMediaUpdatesService.findManyForPayload([...ids.batchUpdates])
        : Promise.resolve([]),
    ]);

    return {
      contacts: new Map(contacts.map((contact) => [contact.id, contact])),
      media: new Map(media.map((entity) => [entity.id, entity])),
      batchUpdates: new Map(batchUpdates.map((batch) => [batch.id, batch])),
    };
  }

  /**
   * Whether a payload is final enough to keep. Only media payloads have a lifecycle; a contact
   * preview is settled the moment it is written.
   */
  private isCacheable(notification: UserNotification): boolean {
    // Batch payloads are judged where they are built (`pendingBatch`): their status is not a media one.
    if (notification.type === 'BATCH_MEDIA_UPDATE') return true;
    const { payload } = notification;
    if (!payload || !('status' in payload)) return true;
    return CACHEABLE_MEDIA_STATUSES.includes(payload.status);
  }
}
