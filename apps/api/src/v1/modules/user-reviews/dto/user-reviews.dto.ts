import { Transform, Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Length, Max, Min } from 'class-validator';
import type { ReviewRateOperator } from '@repo/common-lib/types/user-review';
import { OffsetPaginationRequest } from 'src/common/requests/offset-pagination.request';

export const MIN_REVIEW_LENGTH = 10;
export const MAX_REVIEW_LENGTH = 255;

export class CreateUserReviewDto {
  /**
   * Trimmed before the length check, so a whitespace-only review is rejected. The message is the
   * one the user sees for a too-short or too-long review.
   */
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'Please type a valid review.' })
  @Length(MIN_REVIEW_LENGTH, MAX_REVIEW_LENGTH, { message: 'Please type a valid review.' })
  review!: string;

  @IsInt()
  @Min(1)
  @Max(5)
  @Type(() => Number)
  rate!: number;
}

export class IndexUserReviewsDto extends OffsetPaginationRequest {
  /** Without `rate` the operator is ignored and every review is listed. */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  @Type(() => Number)
  rate?: number;

  /** Defaults to `=` when `rate` is set. */
  @IsOptional()
  @IsIn(['<', '>', '='])
  operator?: ReviewRateOperator;
}
