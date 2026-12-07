import { QueueHelper } from '@repo/backend-lib/utils';
import { UserReviewsService } from './user-reviews.service';

jest.mock('@repo/backend-lib/utils', () => ({
  QueueHelper: { createValidateUserReviewJob: jest.fn(async () => undefined) },
}));

const logger = { info: jest.fn(), error: jest.fn(), warn: jest.fn() };
const carrier = { id: 'trace-1' };
const requestService = (language: string | null = 'en') =>
  ({ log: () => logger, language, pagination: null, traceCarrier: () => carrier }) as never;

describe('UserReviewsService.create', () => {
  beforeEach(() => jest.clearAllMocks());

  it('stores the review and queues its AI check with the request trace', async () => {
    const repo = { create: jest.fn(async () => ({ id: 1, public_id: 'abc', rate: 4 })) };
    const service = new UserReviewsService(repo as never, requestService());

    await expect(service.create(3, { review: 'I really like it here', rate: 4 })).resolves.toEqual({
      public_id: 'abc',
      rate: 4,
    });
    expect(repo.create).toHaveBeenCalledWith(3, 'I really like it here', 4);
    expect(QueueHelper.createValidateUserReviewJob).toHaveBeenCalledWith({ review_id: 1, user_id: 3 }, carrier);
  });

  it('lets a user store more than one review, each queued separately', async () => {
    const repo = { create: jest.fn(async () => ({ id: 2, public_id: 'second', rate: 5 })) };
    const service = new UserReviewsService(repo as never, requestService());

    await service.create(3, { review: 'Another one, still good', rate: 5 });
    expect(QueueHelper.createValidateUserReviewJob).toHaveBeenCalledWith({ review_id: 2, user_id: 3 }, carrier);
  });

  it('does not queue a check when the review was not stored', async () => {
    const repo = { create: jest.fn(async () => { throw new Error('db down'); }) };
    const service = new UserReviewsService(repo as never, requestService());

    await expect(service.create(3, { review: 'Some valid text here', rate: 3 })).rejects.toThrow('db down');
    expect(QueueHelper.createValidateUserReviewJob).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalled();
  });
});
