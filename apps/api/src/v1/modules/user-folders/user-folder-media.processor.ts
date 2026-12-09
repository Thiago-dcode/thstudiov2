import { Processor } from '@nestjs/bullmq';
import { JOB_UPDATE_FOLDER_MEDIA, MEDIA_FOLDER_UPDATE_QUEUE } from '@repo/common-lib/constants/queues';
import type { UpdateFolderMediaJobInput } from '@repo/common-lib/types/user-folder';
import { Job } from 'bullmq';
import { GlobalProcessor } from 'src/common/processors/global.processor';
import { UserFoldersService } from './user-folders.service';

@Processor(MEDIA_FOLDER_UPDATE_QUEUE)
export class UserFolderMediaProcessor extends GlobalProcessor {
  constructor(
    private readonly userFoldersService: UserFoldersService,
  ) {
    super();
  }

  async process(job: Job<UpdateFolderMediaJobInput>): Promise<unknown> {
    switch (job.name) {
      case JOB_UPDATE_FOLDER_MEDIA:
        return await this.userFoldersService.updateMediaInJob(job.data);
      default:
        throw new Error(`Job name "${job.name}" not recognized`);
    }
  }
}
