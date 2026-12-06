import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { CreatedUserReview, PublicUserReview } from '@repo/common-lib/types/user-review';
import { Public } from 'src/common/decorators/public.decorator';
import { RequestService } from 'src/common/services/request.service';
import { CreateUserReviewDto, IndexUserReviewsDto } from './dto/user-reviews.dto';
import { UserReviewsService } from './user-reviews.service';

@Controller('reviews')
export class UserReviewsController {
  constructor(
    private readonly userReviewsService: UserReviewsService,
    private readonly requestService: RequestService,
  ) {}

  /**
   * Every submit calls the paid AI check, so this is kept tight: one try every 5 seconds, three a
   * minute, ten an hour per client. Enough to fix a rejected draft, not enough to burn credits.
   */
  @Throttle({
    short: { limit: 1, ttl: 3000 },
    medium: { limit: 3, ttl: 40000 },
    long: { limit: 10, ttl: 1800000 },
  })
  /** The signed-in user's review. The author is the session user, so nobody can write as someone else. */
  @Post()
  async create(@Body() body: CreateUserReviewDto): Promise<CreatedUserReview> {
    return await this.userReviewsService.create(this.requestService.user.id, body);
  }

  /** Public list, newest first. `rate` + `operator` (`<`, `>`, `=`) filter by stars. */
  @Public()
  @Get()
  async findAll(@Query() query: IndexUserReviewsDto): Promise<PublicUserReview[]> {
    return await this.userReviewsService.findAll(query);
  }
}
