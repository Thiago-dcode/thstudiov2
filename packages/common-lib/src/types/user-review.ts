/** Body of `POST /reviews`. The author is the signed-in user, never a body field. */
export type CreateUserReviewInput = {
  review: string;
  /** Whole stars, 1 to 5. */
  rate: number;
};

/** What `POST /reviews` returns. */
export type CreatedUserReview = {
  public_id: string;
  rate: number;
};

/** One row of the public `GET /reviews`. The review text is in the request language when a translation exists. */
export type PublicUserReview = {
  public_id: string;
  review: string;
  rate: number;
  created_at: Date;
  username: string;
  name: string | null;
};

/** The comparison `GET /reviews` applies to `rate`. */
export type ReviewRateOperator = '<' | '>' | '=';

/** Whether the atelier should offer the review dialog right now. */
export type UserReviewStatus = {
  has_review: boolean;
  should_ask: boolean;
};

/** Payload of the `validate-user-review` job. The worker reads the review text from the row. */
export type ValidateUserReviewJobInput = {
  review_id: number;
  user_id: number;
};
