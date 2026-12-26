import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { UserReviewsController } from './user-reviews.controller';
import { UserReviewsProcessor } from './user-reviews.processor';
import { UserReviewsRepository } from './user-reviews.repository';
import { UserReviewsService } from './user-reviews.service';

@Module({
  imports: [AiModule],
  controllers: [UserReviewsController],
  providers: [UserReviewsRepository, UserReviewsService, UserReviewsProcessor],
  exports: [UserReviewsService],
})
export class UserReviewsModule {}
