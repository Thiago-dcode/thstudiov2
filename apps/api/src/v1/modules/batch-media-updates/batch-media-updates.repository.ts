import { Injectable } from '@nestjs/common';
import { TABLES_ENUM } from '@repo/common-lib/constants/enums';
import type { BatchMediaUpdateSchema } from '@repo/common-lib/schemas/generated/batch-media-update';
import { Query } from '@repo/database/facades';
import { rawRows } from '@repo/database/repositories/user-milestones';
import {
  BATCH_MEDIA_UPDATE_COLUMNS,
  BatchMediaUpdateInsert,
  BatchMediaUpdateUpdate,
  GeneratedBatchMediaUpdatesRepository,
} from './generated/batch-media-updates.repository.base';

@Injectable()
export class BatchMediaUpdatesRepository extends GeneratedBatchMediaUpdatesRepository {
  constructor() {
    super();
  }

  /** Inserts one batch and returns it. */
  async create(data: BatchMediaUpdateInsert): Promise<BatchMediaUpdateSchema> {
    const result = await super._create<BatchMediaUpdateSchema>(data, { select: [...BATCH_MEDIA_UPDATE_COLUMNS] });
    if (!result) {
      throw new Error('Could not create batch media update');
    }
    return result;
  }

  /** Sets a batch's end state (`status`, `count`, `error_message`, `processed_at`) on its own row. */
  async setEndState(id: number, data: BatchMediaUpdateUpdate): Promise<void> {
    const columns = Object.keys(data);
    const values = Object.values(data);
    if (columns.length && values.length) {
      await this.query().where('id', '=', id).update(columns, values);
    }
  }

  /** The batches' payload sources. `folder_name` is stored on the row, so no join is needed. */
  async findManyForPayload(ids: number[]): Promise<BatchMediaUpdateSchema[]> {
    if (!ids.length) return [];
    const result = await Query.raw(
      `SELECT ${BATCH_MEDIA_UPDATE_COLUMNS.join(', ')}
       FROM ${TABLES_ENUM.BATCH_MEDIA_UPDATES}
       WHERE id = ANY($1::int[]);`,
      [ids],
    );
    return rawRows<BatchMediaUpdateSchema>(result);
  }
}
