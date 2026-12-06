import { UserReviewsProcessor } from './user-reviews.processor';

jest.mock('src/common/processors/global.processor', () => ({ GlobalProcessor: class {} }));

const logger = { info: jest.fn(), error: jest.fn(), warn: jest.fn() };
const requestService = { log: () => logger } as never;
const review = (overrides: Record<string, unknown> = {}) => ({
  id: 7,
  user_id: 3,
  review: 'I really like the tool',
  is_valid: false,
  ...overrides,
});
const job = (name: string, data: unknown) => ({ name, data }) as never;

const build = (repo: Record<string, unknown>, ai: Record<string, unknown>) =>
  new UserReviewsProcessor(repo as never, ai as never, requestService);

describe('UserReviewsProcessor', () => {
  beforeEach(() => jest.clearAllMocks());

  it('marks a review valid when the AI passes it', async () => {
    const repo = { findById: jest.fn(async () => review()), markValid: jest.fn(async () => undefined) };
    const ai = { validateReview: jest.fn(async () => ({ is_valid: true })) };

    const result = await build(repo, ai).process(job('validate-user-review', { review_id: 7, user_id: 3 }));

    expect(ai.validateReview).toHaveBeenCalledWith(expect.objectContaining({ id: 7, user_id: 3, review: 'I really like the tool' }), expect.anything());
    expect(repo.markValid).toHaveBeenCalledWith(7);
    expect(result).toEqual({ is_valid: true });
  });

  it('leaves an invalid review not valid and does not throw', async () => {
    const repo = { findById: jest.fn(async () => review({ review: 'sdofijsdfkj' })), markValid: jest.fn() };
    const ai = { validateReview: jest.fn(async () => ({ is_valid: false, not_valid_reason: 'keyboard mash' })) };

    const result = await build(repo, ai).process(job('validate-user-review', { review_id: 7, user_id: 3 }));

    expect(repo.markValid).not.toHaveBeenCalled();
    expect(result).toEqual({ is_valid: false });
  });

  it('does not pay for a check again when the review is already valid', async () => {
    const repo = { findById: jest.fn(async () => review({ is_valid: true })), markValid: jest.fn() };
    const ai = { validateReview: jest.fn() };

    const result = await build(repo, ai).process(job('validate-user-review', { review_id: 7, user_id: 3 }));

    expect(ai.validateReview).not.toHaveBeenCalled();
    expect(result).toEqual({ skipped: 'already-valid' });
  });

  it('skips a review that no longer exists', async () => {
    const repo = { findById: jest.fn(async () => null), markValid: jest.fn() };
    const ai = { validateReview: jest.fn() };

    const result = await build(repo, ai).process(job('validate-user-review', { review_id: 99, user_id: 3 }));

    expect(ai.validateReview).not.toHaveBeenCalled();
    expect(result).toEqual({ skipped: 'not-found' });
  });

  it('rethrows an AI failure so BullMQ retries, and publishes nothing', async () => {
    const repo = { findById: jest.fn(async () => review()), markValid: jest.fn() };
    const ai = { validateReview: jest.fn(async () => { throw new Error('LLM down'); }) };

    await expect(build(repo, ai).process(job('validate-user-review', { review_id: 7, user_id: 3 }))).rejects.toThrow('LLM down');
    expect(repo.markValid).not.toHaveBeenCalled();
  });

  it('treats a second valid review (unique violation) as skipped, not as a retry', async () => {
    const repo = {
      findById: jest.fn(async () => review()),
      markValid: jest.fn(async () => { throw Object.assign(new Error('dup'), { code: '23505' }); }),
    };
    const ai = { validateReview: jest.fn(async () => ({ is_valid: true })) };

    await expect(build(repo, ai).process(job('validate-user-review', { review_id: 7, user_id: 3 }))).resolves.toEqual({
      skipped: 'duplicate-valid',
    });
  });

  it('rejects an unknown job name', async () => {
    await expect(build({}, {}).process(job('something-else', {}))).rejects.toThrow('not recognized');
  });
});
