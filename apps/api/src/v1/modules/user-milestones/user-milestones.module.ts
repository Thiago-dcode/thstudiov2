import { Module } from '@nestjs/common';
import { UserMilestonesController } from './user-milestones.controller';
import { UserMilestonesRepository } from './user-milestones.repository';
import { UserMilestonesService } from './user-milestones.service';

@Module({
  controllers: [UserMilestonesController],
  providers: [UserMilestonesRepository, UserMilestonesService],
  exports: [UserMilestonesService],
})
export class UserMilestonesModule {}
