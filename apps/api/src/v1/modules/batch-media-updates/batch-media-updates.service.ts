import { Injectable } from '@nestjs/common';
import { BATCH_MEDIA_UPDATE_STALE_AFTER_MS } from '@repo/common-lib/constants/limits';
import type { EnumType } from '@repo/common-lib/constants/enums';
import type { BatchMediaUpdateSchema } from '@repo/common-lib/schemas/generated/batch-media-update';
import { BatchMediaUpdatesRepository } from './batch-media-updates.repository';

export type BatchMediaUpdateErrorCode = EnumType<'BATCH_MEDIA_UPDATE_ERROR_CODE'>;

/**
 * A batch as a notification payload reads it. `status` is `error` (with `error_message` `STALE`)
 * for a batch that stayed `loading` past the stale cut-off; `loading` is the stored state, which the
 * payload cache must respect.
 */
export type BatchMediaUpdateForPayload = Omit<BatchMediaUpdateSchema, 'status' | 'error_message'> & {
  status: EnumType<'BATCH_MEDIA_UPDATE_STATUS'>;
  error_message: BatchMediaUpdateErrorCode | null;
  loading: boolean;
};

@Injectable()
export class BatchMediaUpdatesService {
  constructor(private readonly batchMediaUpdatesRepository: BatchMediaUpdatesRepository) {}

  /**
   * A folder edit or delete has been requested: one row, `loading`, nothing written yet. The folder
   * id is null once the folder is gone (a DELETE batch removes its own folder and keeps the row).
   */
  async create(
    { user_id, folder_id, folder_name, action, include_children }: {
      user_id: number;
      folder_id: number;
      folder_name: string;
      action: EnumType<'BATCH_MEDIA_UPDATE_ACTION'>;
      include_children: boolean;
    },
  ): Promise<BatchMediaUpdateSchema> {
    return this.batchMediaUpdatesRepository.create({
      user_id,
      folder_id,
      folder_name,
      action,
      include_children,
      status: 'loading',
      count: 0,
    });
  }

  async findById(id: number): Promise<BatchMediaUpdateSchema | null> {
    return this.batchMediaUpdatesRepository.findById(id);
  }

  /** The end state, written by the job. `errorCode` is set only with status `error`. */
  async finish(
    id: number,
    { status, count, errorCode }: { status: Exclude<EnumType<'BATCH_MEDIA_UPDATE_STATUS'>, 'loading'>; count: number; errorCode: BatchMediaUpdateErrorCode | null },
  ): Promise<void> {
    await this.batchMediaUpdatesRepository.setEndState(id, {
      status,
      count,
      error_message: errorCode,
      processed_at: new Date(),
    });
  }

  /** The batches' payload sources, with the stale cut-off applied. */
  async findManyForPayload(ids: number[]): Promise<BatchMediaUpdateForPayload[]> {
    const now = Date.now();
    const rows = await this.batchMediaUpdatesRepository.findManyForPayload(ids);
    return rows.map((row) => {
      const loading = row.status === 'loading';
      const stale = loading && now - new Date(row.created_at).getTime() > BATCH_MEDIA_UPDATE_STALE_AFTER_MS;
      if (stale) return { ...row, status: 'error', error_message: 'STALE', loading };
      return { ...row, loading };
    });
  }
}
