import { Module } from '@nestjs/common';
import { UserExtraDataService } from './user-extra-data.service';
import { UserExtraDataRepository } from './user-extra-data.repository';
import { UserExtraDataProcessor } from './user-extra-data.processor';
import { PlansModule } from '../plans/plans.module';
import { UserStorageRequestModule } from '../user-storage-requests/user-storage-request.module';

@Module({
  imports: [
    PlansModule,
    UserStorageRequestModule,
  ],
  providers: [
    UserExtraDataService,
    UserExtraDataRepository,
    UserExtraDataProcessor,
  ],
  exports: [UserExtraDataRepository, UserExtraDataService],
})
export class UserExtraDataModule {}
