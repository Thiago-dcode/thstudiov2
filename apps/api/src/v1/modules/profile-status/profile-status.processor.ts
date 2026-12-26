import { Injectable } from '@nestjs/common';
import {
  JOB_UPDATE_PROFILE_STATUS,
} from '@repo/common-lib/constants/queues';
import { UpdateProfileStatusJobInput } from '@repo/common-lib/types/profile-status';
import { QueueConsumer } from 'src/common/messaging/queue-consumer';
import { profileStatusQueue, type ProfileStatusJobs } from '@repo/messaging/queues';
import type { JobHandlers } from '@repo/messaging/services/message-service';
import { ProfileStatusService } from './profile-status.service';

@Injectable()
export class ProfileStatusProcessor extends QueueConsumer<ProfileStatusJobs> {
  readonly queue = profileStatusQueue;
  constructor(
    private readonly profileStatusService: ProfileStatusService,
  ) {
    super();
  }

  readonly handlers: JobHandlers<ProfileStatusJobs> = {
    [JOB_UPDATE_PROFILE_STATUS]: (job) => this.handleUpdate(job.payload),
  };

  private async handleUpdate(input: UpdateProfileStatusJobInput) {
    await this.profileStatusService.applyUpdate(input.user_id, input.fields);
  }
}
