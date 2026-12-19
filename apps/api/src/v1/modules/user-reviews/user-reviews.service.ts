import { Injectable } from '@nestjs/common';
import { JobDispatcher } from '@repo/messaging/job-dispatcher';
import type { CreatedUserReview, CreateUserReviewInput, PublicUserReview } from '@repo/common-lib/types/user-review';
import { DEFAULT_LANGUAGE } from '@repo/common-lib/constants/language';
import { RequestService, type ApiLogger } from 'src/common/services/request.service';
import { IndexUserReviewsDto } from './dto/user-reviews.dto';
import { UserReviewsRepository } from './user-reviews.repository';

@Injectable()
export class UserReviewsService {
  private readonly log: ApiLogger;

  constructor(
    private readonly userReviewsRepository: UserReviewsRepository,
    private readonly requestService: RequestService,
  ) {
    this.log = this.requestService.log('user-reviews', { operation: 'user-review' });
  }

  /**
   * Stores the review as not valid, then queues the AI check. The job marks it valid when the
   * check passes; until then it is not shown.
   */
  async create(userId: number, input: CreateUserReviewInput): Promise<CreatedUserReview> {
    try {
      const created = await this.userReviewsRepository.create(userId, input.review, input.rate);
        JobDispatcher.createValidateUserReviewJob(
        { review_id: created.id, user_id: userId },
        this.requestService.traceCarrier(),
      );
      this.log.info('User review created', { user_id: userId, review_id: created.id, rate: input.rate });
      return { public_id: created.public_id, rate: created.rate };
    } catch (error) {
      this.log.error('User review create failed', { user_id: userId, error: (error as Error).message });
      throw error;
    }
  }

  async findAll(query: IndexUserReviewsDto): Promise<PublicUserReview[]> {
    const hasRate = query.rate !== undefined;
    const { rows, pagination } = await this.userReviewsRepository.findPage({
      rate: query.rate,
      operator: hasRate ? (query.operator ?? '=') : '=',
      lang: this.requestService.language ?? DEFAULT_LANGUAGE,
      // Always paginated: the shared helper returns no limit when the flag is off.
      pagination: { paginated: true, page: query.page, per_page: query.per_page },
    });

    this.requestService.pagination = pagination;
    return rows;
  }

  /** Any review the user has written, valid or not, means the dialog is not asked again. */
  async hasReview(userId: number): Promise<boolean> {
    return (await this.userReviewsRepository.findIdByUserId(userId)) !== null;
  }

  async hasPortfolioOrCollection(userId: number): Promise<boolean> {
    return await this.userReviewsRepository.hasPortfolioOrCollection(userId);
  }
}
