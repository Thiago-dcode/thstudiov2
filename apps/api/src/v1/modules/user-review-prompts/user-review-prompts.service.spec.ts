import { askLaterDelayDays, shouldAskForReview, UserReviewPromptsService } from './user-review-prompts.service';

describe('askLaterDelayDays', () => {
  it('returns 7, then 14, then keeps 30 for every later answer', () => {
    expect(askLaterDelayDays(0)).toBe(7);
    expect(askLaterDelayDays(1)).toBe(14);
    expect(askLaterDelayDays(2)).toBe(30);
    expect(askLaterDelayDays(9)).toBe(30);
  });
});

describe('shouldAskForReview', () => {
  const now = new Date('2026-12-10T12:00:00Z');
  const base = { hasReview: false, hasWork: true, prompt: null, now };

  it('asks a user with work and no review and no prompt state', () => {
    expect(shouldAskForReview(base)).toBe(true);
  });

  it('never asks a user who already reviewed', () => {
    expect(shouldAskForReview({ ...base, hasReview: true })).toBe(false);
  });

  it('never asks before the user has a portfolio or collection', () => {
    expect(shouldAskForReview({ ...base, hasWork: false })).toBe(false);
  });

  it('never asks after "don\'t ask again"', () => {
    expect(shouldAskForReview({ ...base, prompt: { next_ask_at: null, dismissed_at: now } })).toBe(false);
  });

  it('waits until next_ask_at has passed', () => {
    const later = new Date('2026-12-11T12:00:00Z');
    expect(shouldAskForReview({ ...base, prompt: { next_ask_at: later, dismissed_at: null } })).toBe(false);
    expect(shouldAskForReview({ ...base, prompt: { next_ask_at: now, dismissed_at: null } })).toBe(true);
  });
});

describe('UserReviewPromptsService.askLater', () => {
  it('schedules the next ask from the stored ask_count', async () => {
    const recordAskLater = jest.fn(async () => undefined);
    const service = new UserReviewPromptsService(
      {
        findByUserId: jest.fn(async () => ({ user_id: 7, ask_count: 1, next_ask_at: null, dismissed_at: null })),
        recordAskLater,
        recordDismissed: jest.fn(),
      } as never,
      { log: () => ({ info: jest.fn(), error: jest.fn(), warn: jest.fn() }) } as never,
    );

    const before = Date.now();
    await service.askLater(7);

    const [userId, nextAskAt] = recordAskLater.mock.calls[0] as unknown as [number, Date];
    expect(userId).toBe(7);
    const days = (nextAskAt.getTime() - before) / (24 * 60 * 60 * 1000);
    expect(Math.round(days)).toBe(14);
  });
});
