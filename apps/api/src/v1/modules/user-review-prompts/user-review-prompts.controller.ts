import { Controller, HttpCode, Post } from '@nestjs/common';
import { RequestService } from 'src/common/services/request.service';
import { UserReviewPromptsService } from './user-review-prompts.service';

@Controller('user-review-prompts')
export class UserReviewPromptsController {
  constructor(
    private readonly userReviewPromptsService: UserReviewPromptsService,
    private readonly requestService: RequestService,
  ) {}

  /** "Ask later": the dialog returns after 7, 14, then every 30 days. */
  @HttpCode(204)
  @Post('ask-later')
  async askLater(): Promise<void> {
    await this.userReviewPromptsService.askLater(this.requestService.user.id);
  }

  /** "Don't ask again": the dialog never returns for the signed-in user. */
  @HttpCode(204)
  @Post('dont-ask-again')
  async dontAskAgain(): Promise<void> {
    await this.userReviewPromptsService.dontAskAgain(this.requestService.user.id);
  }
}
