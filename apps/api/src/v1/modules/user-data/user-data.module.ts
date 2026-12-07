import { Module } from '@nestjs/common';
import { PlansModule } from '../plans/plans.module';
import { ProfileStatusModule } from '../profile-status/profile-status.module';
import { UserBenefitModule } from '../user-benefit/user-benefit.module';
import { UserExtraDataModule } from '../user-extra-data/user-extra-data.module';
import { UserReviewPromptsModule } from '../user-review-prompts/user-review-prompts.module';
import { UserReviewsModule } from '../user-reviews/user-reviews.module';
import { UserModule } from '../users/users.module';
import { UserDataController } from './user-data.controller';
import { UserDataService } from './user-data.service';

@Module({
  imports: [
    UserModule,
    UserExtraDataModule,
    PlansModule,
    ProfileStatusModule,
    UserBenefitModule,
    UserReviewsModule,
    UserReviewPromptsModule,
  ],
  controllers: [UserDataController],
  providers: [UserDataService],
})
export class UserDataModule {}
