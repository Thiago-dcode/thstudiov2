import { Injectable } from '@nestjs/common';
import { JOB_UPDATE_FOLDER_MEDIA } from '@repo/common-lib/constants/queues';
import { QueueConsumer } from 'src/common/messaging/queue-consumer';
import { mediaFolderUpdateQueue, type MediaFolderUpdateJobs } from '@repo/messaging/queues';
import type { JobHandlers } from '@repo/messaging/services/message-service';
import { UserFoldersService } from './user-folders.service';

@Injectable()
export class UserFolderMediaProcessor extends QueueConsumer<MediaFolderUpdateJobs> {
  readonly queue = mediaFolderUpdateQueue;
  constructor(
    private readonly userFoldersService: UserFoldersService,
  ) {
    super();
  }

  readonly handlers: JobHandlers<MediaFolderUpdateJobs> = {
    [JOB_UPDATE_FOLDER_MEDIA]: (job) => this.userFoldersService.updateMediaInJob(job.payload),
  };
}
