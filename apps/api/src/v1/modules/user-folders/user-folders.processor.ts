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

  /** Never throws: the batch row records the outcome (see `removeFolderInJob`). */
  private async deleteFolder(job: Job<DeleteUserFolderJobInput>) {
    return await this.userFoldersService.removeFolderInJob(job.data);
  }
}
