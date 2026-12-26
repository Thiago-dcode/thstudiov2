import { Injectable } from '@nestjs/common';
import { JOB_DELETE_USER_FOLDER } from '@repo/common-lib/constants/queues';
import type { DeleteUserFolderJobInput } from '@repo/common-lib/types/user-folder';
import { QueueConsumer } from 'src/common/messaging/queue-consumer';
import { userFoldersQueue, type UserFoldersJobs } from '@repo/messaging/queues';
import type { JobHandlers } from '@repo/messaging/services/message-service';
import { UserFoldersService } from './user-folders.service';

@Injectable()
export class UserFoldersProcessor extends QueueConsumer<UserFoldersJobs> {
  readonly queue = userFoldersQueue;
  constructor(
    private readonly userFoldersService: UserFoldersService,
  ) {
    super();
  }

  readonly handlers: JobHandlers<UserFoldersJobs> = {
    [JOB_DELETE_USER_FOLDER]: (job) => this.deleteFolder(job.payload),
  };

  /** Never throws: the batch row records the outcome (see `removeFolderInJob`). */
  private async deleteFolder(payload: DeleteUserFolderJobInput) {
    return await this.userFoldersService.removeFolderInJob(payload);
  }
}
