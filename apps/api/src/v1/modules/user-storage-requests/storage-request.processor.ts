import { Injectable } from '@nestjs/common';
import { UserStorageRequestRepository } from './user-storage-request.repository';
import { CreateUserStorageRequestInput } from '@repo/common-lib/types/user-storage-request';
import {
  JOB_CREATE_STORAGE_REQUEST,
} from '@repo/common-lib/constants/queues';
import { QueueConsumer } from 'src/common/messaging/queue-consumer';
import { storageRequestsQueue, type StorageRequestsJobs } from '@repo/messaging/queues';
import type { JobHandlers } from '@repo/messaging/services/message-service';
import { apiLogger } from 'src/common/services/request.service';

@Injectable()
export class StorageRequestProcessor extends QueueConsumer<StorageRequestsJobs> {
  readonly queue = storageRequestsQueue;
  constructor(
    private readonly userStorageRequestRepository: UserStorageRequestRepository,
  ) {
    super();
  }

  // ==================== JOB PROCESSOR ====================

  readonly handlers: JobHandlers<StorageRequestsJobs> = {
    [JOB_CREATE_STORAGE_REQUEST]: (job) => this.createStorageRequest(job.payload),
  };

  // ==================== JOB HANDLERS ====================

  private async createStorageRequest(data: CreateUserStorageRequestInput) {
    const log = apiLogger('user-storage-requests', { operation: 'create-storage-request' });
    try {
      const storageRequest = await this.userStorageRequestRepository.create(data);
      log.info(
        `Storage request created: ${data.path} (${data.bytes} bytes)`,
        {
          user_id: data.user_id,
          path: data.path,
          bytes: data.bytes,
        },
      );

      return storageRequest;
    } catch (error) {
      log.error(
        `Failed to create storage request: ${data.path} - ${error instanceof Error ? error.message : 'Unknown error'}`,
        error,
      );
      throw error;
    }
  }
}

