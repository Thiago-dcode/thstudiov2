import { Injectable } from '@nestjs/common';
import { TABLES_ENUM } from '@repo/common-lib/constants/enums';
import type { OffsetPaginationRequest } from '@repo/common-lib/types/request';
import type { CreatedUserReview, PublicUserReview, ReviewRateOperator } from '@repo/common-lib/types/user-review';
import { Query } from '@repo/database/facades';
import { GeneratedUserReviewsRepository } from './generated/user-reviews.repository.base';

/** The only SQL spellings `rate` can be compared with. Anything else never reaches the query. */
const RATE_OPERATOR_SQL: Record<ReviewRateOperator, '<' | '>' | '='> = {
  '<': '<',
  '>': '>',
  '=': '=',
};

export type UserReviewPageFilter = {
  rate?: number;
  operator: ReviewRateOperator;
  /** The request language code (e.g. `EN`). Joined into the translation condition, so it is checked. */
  lang: string;
  pagination: OffsetPaginationRequest;
};

@Injectable()
export class UserReviewsRepository extends GeneratedUserReviewsRepository {
  constructor() {
    super();
  }

  /** The user's latest review, valid or not. Any review, however it was judged, stops the prompt. */
  async findIdByUserId(userId: number): Promise<number | null> {
    const row = await this._findOneBy<{ id: number }>('user_id', userId, { select: ['user_reviews.id'] });
    return row?.id ?? null;
  }

  /** Called by the validation job. The partial unique index rejects a second valid review (23505). */
  async markValid(reviewId: number): Promise<void> {
    await this.query().where('id', '=', reviewId).update(['is_valid'], [true]);
  }

  /** Stored as not valid. Only the validation job can make it count. */
  async create(userId: number, review: string, rate: number): Promise<CreatedUserReview & { id: number }> {
    const row = await this.query().insertAndGet<CreatedUserReview & { id: number }>(
      ['user_id', 'review', 'rate'],
      [userId, review, rate],
    );
    return { id: row.id, public_id: row.public_id, rate: row.rate };
  }


  /**
   * Newest first, paginated by the shared offset helper. The request language's translation wins;
   * `user_reviews.review` is the fallback. Only the author's public fields are selected.
   */
  async findPage(filter: UserReviewPageFilter) {
    if (!/^[A-Za-z]{2,3}(-[A-Za-z]{2,4})?$/.test(filter.lang)) {
      throw new Error(`Invalid review language: ${filter.lang}`);
    }

    const query = this.query()
      .rawSelect(
        [
          'user_reviews.public_id',
          'COALESCE(user_review_translations.review, user_reviews.review) AS review',
          'user_reviews.rate',
          'user_reviews.created_at',
          'users.username',
          'users.name',
        ].join(', '),
      )
      .join('user_id', TABLES_ENUM.USERS, 'id', 'INNER')
      .join(
        'id',
        TABLES_ENUM.USER_REVIEW_TRANSLATIONS,
        'review_id',
        'LEFT',
        `AND ${TABLES_ENUM.USER_REVIEW_TRANSLATIONS}.lang = '${filter.lang}'`,
      );

    // Only reviews marked legit are listed (see `user_reviews.is_valid`).
    query.where('user_reviews.is_valid', '=', true);
    // Same visibility as the public profile: a deactivated, banned or pending-deletion account is
    // hidden everywhere, so its name and username must not leak through its review either.
    query.where('users.is_active', '=', true);
    query.where('users.banned', '=', false);
    query.where('users.deletion_requested_at', '=', null);

    if (filter.rate !== undefined) {
      query.where('user_reviews.rate', RATE_OPERATOR_SQL[filter.operator], filter.rate);
    }
    query.orderBy('user_reviews.created_at', 'DESC');

    const pagination = await this.handleOffsetPagination(query, filter.pagination);
    const rows = (await query.get<PublicUserReview[]>()) ?? [];
    return { rows, pagination };
  }

  /** True when the user has at least one portfolio or collection (the dialog's precondition). */
  async hasPortfolioOrCollection(userId: number): Promise<boolean> {
    const result = await Query.raw(
      `SELECT (EXISTS (SELECT 1 FROM ${TABLES_ENUM.PORTFOLIOS} WHERE user_id = $1)
            OR EXISTS (SELECT 1 FROM ${TABLES_ENUM.COLLECTIONS} WHERE user_id = $1)) AS has_work`,
      [userId],
    );
    return result.rows?.[0]?.has_work === true;
  }
}
