import { Module } from '@nestjs/common';
import { ProfileStatusProcessor } from './profile-status.processor';
import { ProfileStatusRepository } from './profile-status.repository';
import { ProfileStatusService } from './profile-status.service';
import { ProfileStatusTask } from './profile-status.task';
import { UserMilestonesModule } from '../user-milestones/user-milestones.module';

@Module({
  imports: [
    UserMilestonesModule,
  ],
  providers: [
    ProfileStatusRepository,
    ProfileStatusService,
    ProfileStatusProcessor,
    ProfileStatusTask,
  ],
  exports: [ProfileStatusService],
})
export class ProfileStatusModule {}
