import { Processor } from '@nestjs/bullmq';
import { JOB_DELETE_USER_FOLDER, USER_FOLDERS_QUEUE } from '@repo/common-lib/constants/queues';
import type { DeleteUserFolderJobInput } from '@repo/common-lib/types/user-folder';
import { Job } from 'bullmq';
import { GlobalProcessor } from 'src/common/processors/global.processor';
import { UserFoldersService } from './user-folders.service';

@Processor(USER_FOLDERS_QUEUE)
export class UserFoldersProcessor extends GlobalProcessor {
  constructor(
    private readonly userFoldersService: UserFoldersService,
  ) {
    super();
  }

  async process(job: Job<DeleteUserFolderJobInput>): Promise<unknown> {
    switch (job.name) {
      case JOB_DELETE_USER_FOLDER:
        return await this.deleteFolder(job);
      default:
        throw new Error(`Job name "${job.name}" not recognized`);
    }
  }

  /** Throws while a failed media keeps the folder alive, so BullMQ retries what is left. */
  private async deleteFolder(job: Job<DeleteUserFolderJobInput>) {
    const result = await this.userFoldersService.deleteWithMedia(job.data, { announceMarks: false });
    // A live media moved into the subtree after the request snapshot keeps the folder alive.
    // Retry metadata cleanup; the request-time tombstones and hard-delete pass own media rows.
    if (result.status === 'incomplete') {
      throw new Error('Folder delete incomplete: live media remains in the subtree');
    }
    return result;
  }
}
