import { Module } from '@nestjs/common';
import { UserReviewPromptsController } from './user-review-prompts.controller';
import { UserReviewPromptsRepository } from './user-review-prompts.repository';
import { UserReviewPromptsService } from './user-review-prompts.service';

@Module({
  controllers: [UserReviewPromptsController],
  providers: [UserReviewPromptsRepository, UserReviewPromptsService],
  exports: [UserReviewPromptsService],
})
export class UserReviewPromptsModule {}
