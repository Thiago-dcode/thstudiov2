import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { USER_REVIEWS_QUEUE } from '@repo/common-lib/constants/queues';
import { AiModule } from '../ai/ai.module';
import { UserReviewsController } from './user-reviews.controller';
import { UserReviewsProcessor } from './user-reviews.processor';
import { UserReviewsRepository } from './user-reviews.repository';
import { UserReviewsService } from './user-reviews.service';

@Module({
  imports: [AiModule, BullModule.registerQueue({ name: USER_REVIEWS_QUEUE })],
  controllers: [UserReviewsController],
  providers: [UserReviewsRepository, UserReviewsService, UserReviewsProcessor],
  exports: [UserReviewsService],
})
export class UserReviewsModule {}
