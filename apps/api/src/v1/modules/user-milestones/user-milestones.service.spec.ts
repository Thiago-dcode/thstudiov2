import { consoleRequestService } from 'src/common/testing/console-logger';
import { UserMilestonesService } from './user-milestones.service';

const SECRET_EMAIL = 'victim@example.com';

const build = () => {
  const lines: any[] = [];
  for (const method of ['log', 'warn', 'error', 'debug'] as const) {
    jest.spyOn(console, method).mockImplementation((line: unknown) => {
      try {
        lines.push(JSON.parse(String(line)));
      } catch {
        /* not a log line */
      }
    });
  }
  const repository = {
    record: jest.fn().mockResolvedValue(true),
    recordFirstPortfolioPublished: jest.fn().mockResolvedValue(true),
    recordFirstCollectionCreated: jest.fn().mockResolvedValue(true),
    claim: jest.fn().mockResolvedValue([]),
  };
  const service = new UserMilestonesService(repository as never, consoleRequestService());
  const milestoneLines = () => lines.filter((l) => l.channel === 'user-milestones');
  return { service, repository, lines, milestoneLines };
};

describe('UserMilestonesService', () => {
  afterEach(() => jest.restoreAllMocks());

  describe('claim (AC-12, AC-33)', () => {
    it('AC-12: maps keys to names, keeps params, and returns achieved_at as an ISO string', async () => {
      const { service, repository } = build();
      const achieved = new Date('2026-11-28T10:00:00.000Z');
      repository.claim.mockResolvedValue([
        { key: 'sign_up', params: { method: 'email' }, achieved_at: achieved },
        { key: 'subscription_started:sub_123', params: { plan_id: 'plus', value: 9 }, achieved_at: achieved },
      ]);

      await expect(service.claim(7)).resolves.toEqual({
        milestones: [
          { name: 'sign_up', params: { method: 'email' }, achieved_at: '2026-11-28T10:00:00.000Z' },
          {
            name: 'subscription_started',
            params: { plan_id: 'plus', value: 9 },
            achieved_at: '2026-11-28T10:00:00.000Z',
          },
        ],
      });
      expect(repository.claim).toHaveBeenCalledWith(7, 7);
    });

    it('AC-12: an achieved_at that arrives as an ISO string stays a valid ISO string', async () => {
      const { service, repository } = build();
      repository.claim.mockResolvedValue([
        { key: 'profile_completed', params: {}, achieved_at: '2026-11-28T10:00:00.000Z' },
      ]);
      const { milestones } = await service.claim(7);
      expect(milestones[0].achieved_at).toBe('2026-11-28T10:00:00.000Z');
    });

    it('AC-12: unknown keys are dropped (but still consumed by the repository)', async () => {
      const { service, repository } = build();
      repository.claim.mockResolvedValue([
        { key: 'legacy_thing', params: {}, achieved_at: new Date() },
        { key: 'sign_up', params: { method: 'google' }, achieved_at: new Date() },
      ]);
      const { milestones } = await service.claim(7);
      expect(milestones.map((m) => m.name)).toEqual(['sign_up']);
    });

    it('AC-12: nothing to claim gives an empty list', async () => {
      const { service } = build();
      await expect(service.claim(7)).resolves.toEqual({ milestones: [] });
    });

    it('AC-33: an empty claim writes no milestone line', async () => {
      const { service, milestoneLines } = build();
      await service.claim(7);
      expect(milestoneLines()).toHaveLength(0);
    });

    it('AC-33: a claim of only unknown keys writes no line either', async () => {
      const { service, repository, milestoneLines } = build();
      repository.claim.mockResolvedValue([{ key: 'legacy', params: {}, achieved_at: new Date() }]);
      await service.claim(7);
      expect(milestoneLines()).toHaveLength(0);
    });

    it('AC-33: a non-empty claim writes exactly one info "Milestones claimed" line', async () => {
      const { service, repository, milestoneLines } = build();
      repository.claim.mockResolvedValue([
        { key: 'sign_up', params: { method: 'email' }, achieved_at: new Date() },
        { key: 'subscription_started:sub_9', params: {}, achieved_at: new Date() },
      ]);
      await service.claim(7);

      const found = milestoneLines();
      expect(found).toHaveLength(1);
      expect(found[0]).toMatchObject({
        level: 'INFO',
        message: 'Milestones claimed',
        channel: 'user-milestones',
        operation: 'milestone-claim',
        extraInfo: { user_id: 7, count: 2, milestones: ['sign_up', 'subscription_started'] },
      });
    });

    it('AC-33: the claim line carries no params, key scope (Stripe id) or email', async () => {
      const { service, repository, milestoneLines } = build();
      repository.claim.mockResolvedValue([
        { key: 'subscription_started:sub_SECRET', params: { transaction_id: 'sub_SECRET' }, achieved_at: new Date() },
      ]);
      await service.claim(7);
      const dumped = JSON.stringify(milestoneLines());
      expect(dumped).not.toContain('sub_SECRET');
      expect(dumped).not.toContain('transaction_id');
    });

    it('AC-12: a DB failure propagates (the exception filter logs it) and is not logged twice here', async () => {
      const { service, repository, milestoneLines } = build();
      repository.claim.mockRejectedValue(new Error('db down'));
      await expect(service.claim(7)).rejects.toThrow('db down');
      expect(milestoneLines()).toHaveLength(0);
    });
  });

  describe('record* (AC-3, AC-11, AC-32)', () => {
    it('AC-5: recordSignUp records the bare sign_up key with the method', async () => {
      const { service, repository } = build();
      await expect(service.recordSignUp(7, 'google', 'oauth-callback')).resolves.toBe(true);
      expect(repository.record).toHaveBeenCalledWith(7, 'sign_up', { method: 'google' });
    });

    it('AC-9: recordProfileCompleted records profile_completed with empty params', async () => {
      const { service, repository } = build();
      await service.recordProfileCompleted(7);
      expect(repository.record).toHaveBeenCalledWith(7, 'profile_completed', {});
    });

    it('AC-8: recordFirstPortfolioPublished delegates to the gated INSERT...SELECT', async () => {
      const { service, repository } = build();
      await service.recordFirstPortfolioPublished(7, 55, 'portfolio-create');
      expect(repository.recordFirstPortfolioPublished).toHaveBeenCalledWith(7, 55);
    });

    it('AC-7: recordFirstCollectionCreated delegates to the gated INSERT...SELECT with (userId, collectionId)', async () => {
      const { service, repository } = build();
      await expect(service.recordFirstCollectionCreated(7, 55, 'collection-create')).resolves.toBe(true);
      expect(repository.recordFirstCollectionCreated).toHaveBeenCalledWith(7, 55);
    });

    it('AC-9: a collection success line carries milestone, step and collection_id', async () => {
      const { service, milestoneLines } = build();
      await service.recordFirstCollectionCreated(7, 55, 'collection-create');
      const found = milestoneLines();
      expect(found).toHaveLength(1);
      expect(found[0]).toMatchObject({
        level: 'INFO',
        message: 'Milestone recorded',
        operation: 'milestone-record',
        extraInfo: { user_id: 7, milestone: 'first_collection_created', step: 'collection-create', collection_id: 55 },
      });
    });

    it('AC-9: a collection conflict (false) writes no line', async () => {
      const { service, repository, milestoneLines } = build();
      repository.recordFirstCollectionCreated.mockResolvedValue(false);
      await expect(service.recordFirstCollectionCreated(7, 55, 'collection-update')).resolves.toBe(false);
      expect(milestoneLines()).toHaveLength(0);
    });

    it('AC-8: the collection failure line has collection_id, step, error_name and no message', async () => {
      const { service, repository, milestoneLines } = build();
      repository.recordFirstCollectionCreated.mockRejectedValue(new RangeError(`oops ${SECRET_EMAIL} select 1`));
      await expect(service.recordFirstCollectionCreated(7, 55, 'collection-status')).resolves.toBe(false);
      const found = milestoneLines();
      expect(found).toHaveLength(1);
      expect(found[0]).toMatchObject({
        level: 'WARN',
        message: 'Milestone record failed',
        channel: 'user-milestones',
        operation: 'milestone-record',
        extraInfo: {
          user_id: 7,
          milestone: 'first_collection_created',
          step: 'collection-status',
          collection_id: 55,
          error_name: 'RangeError',
        },
      });
      const dumped = JSON.stringify(found);
      expect(dumped).not.toContain(SECRET_EMAIL);
      expect(dumped).not.toContain('select 1');
    });

    it('AC-10: claim maps first_collection_created to its name with params', async () => {
      const { service, repository, milestoneLines } = build();
      const achieved = new Date('2026-12-01T10:00:00.000Z');
      repository.claim.mockResolvedValue([
        { key: 'first_collection_created', params: { artwork_count: 3, hours_since_signup: 4 }, achieved_at: achieved },
      ]);
      await expect(service.claim(7)).resolves.toEqual({
        milestones: [
          {
            name: 'first_collection_created',
            params: { artwork_count: 3, hours_since_signup: 4 },
            achieved_at: '2026-12-01T10:00:00.000Z',
          },
        ],
      });
      expect(milestoneLines()[0].extraInfo.milestones).toEqual(['first_collection_created']);
    });

    it('AC-10: recordSubscriptionStarted keys by Stripe sub id and adds EUR + transaction_id', async () => {
      const { service, repository } = build();
      await service.recordSubscriptionStarted(7, {
        stripeSubscriptionId: 'sub_123',
        plan_id: 'plus',
        billing_cycle: 'monthly',
        value: 9.99,
        is_trial: true,
      });
      expect(repository.record).toHaveBeenCalledWith(7, 'subscription_started:sub_123', {
        plan_id: 'plus',
        billing_cycle: 'monthly',
        value: 9.99,
        is_trial: true,
        currency: 'EUR',
        transaction_id: 'sub_123',
      });
    });

    it('AC-3: a conflict (false) is silent: no line at all', async () => {
      const { service, repository, milestoneLines } = build();
      repository.record.mockResolvedValue(false);
      await expect(service.recordSignUp(7, 'email', 'verify-2fa')).resolves.toBe(false);
      expect(milestoneLines()).toHaveLength(0);
    });

    it('AC-3: an inserted row writes one info "Milestone recorded" line with milestone, step and user_id', async () => {
      const { service, milestoneLines } = build();
      await service.recordSignUp(7, 'email', 'verify-2fa');
      const found = milestoneLines();
      expect(found).toHaveLength(1);
      expect(found[0]).toMatchObject({
        level: 'INFO',
        message: 'Milestone recorded',
        channel: 'user-milestones',
        operation: 'milestone-record',
        extraInfo: { user_id: 7, milestone: 'sign_up', step: 'verify-2fa' },
      });
    });

    it('AC-32: a failing record resolves (never rejects) with false', async () => {
      const { service, repository } = build();
      repository.record.mockRejectedValue(new Error('relation "user_milestones" does not exist'));
      await expect(service.recordSignUp(7, 'email', 'verify-2fa')).resolves.toBe(false);
    });

    it.each([
      ['recordSignUp', (s: UserMilestonesService) => s.recordSignUp(7, 'email', 'verify-2fa'), 'record'],
      ['recordProfileCompleted', (s: UserMilestonesService) => s.recordProfileCompleted(7), 'record'],
      [
        'recordFirstPortfolioPublished',
        (s: UserMilestonesService) => s.recordFirstPortfolioPublished(7, 3, 'portfolio-update'),
        'recordFirstPortfolioPublished',
      ],
      [
        'recordFirstCollectionCreated',
        (s: UserMilestonesService) => s.recordFirstCollectionCreated(7, 3, 'collection-update'),
        'recordFirstCollectionCreated',
      ],
      [
        'recordSubscriptionStarted',
        (s: UserMilestonesService) =>
          s.recordSubscriptionStarted(7, {
            stripeSubscriptionId: 'sub_1',
            plan_id: 'free',
            billing_cycle: 'monthly',
            value: 0,
            is_trial: false,
          }),
        'record',
      ],
    ])('AC-11: %s never rejects when the repository throws', async (_name, call, method) => {
      const { service, repository } = build();
      (repository as any)[method].mockRejectedValue(new Error('db down'));
      await expect(call(service)).resolves.toBe(false);
    });

    it('AC-32: the failure writes exactly one warn line with milestone, step, user_id and error_name', async () => {
      const { service, repository, milestoneLines } = build();
      repository.record.mockRejectedValue(new TypeError(`insert failed for ${SECRET_EMAIL}`));
      await service.recordSignUp(7, 'email', 'verify-2fa');

      const found = milestoneLines();
      expect(found).toHaveLength(1);
      expect(found[0]).toMatchObject({
        level: 'WARN',
        message: 'Milestone record failed',
        channel: 'user-milestones',
        operation: 'milestone-record',
        extraInfo: { user_id: 7, milestone: 'sign_up', step: 'verify-2fa', error_name: 'TypeError' },
      });
    });

    it('AC-32: the failure line has no error message, email, params, code or token', async () => {
      const { service, repository, milestoneLines } = build();
      repository.record.mockRejectedValue(new Error(`dup key value (${SECRET_EMAIL}) token=abc123`));
      await service.recordSignUp(7, 'email', 'verify-2fa');
      const dumped = JSON.stringify(milestoneLines());
      expect(dumped).not.toContain(SECRET_EMAIL);
      expect(dumped).not.toContain('abc123');
      expect(dumped).not.toContain('dup key');
      expect(dumped).not.toMatch(/"method"/);
    });

    it('AC-32: a non-Error rejection still logs a warn with a type-name error_name', async () => {
      const { service, repository, milestoneLines } = build();
      repository.record.mockRejectedValue('boom');
      await service.recordProfileCompleted(7);
      expect(milestoneLines()[0].extraInfo).toMatchObject({ error_name: 'string', step: 'profile-status' });
    });

    it('AC-10: the Stripe failure line carries stripe_subscription_id, and the portfolio one portfolio_id', async () => {
      const { service, repository, milestoneLines } = build();
      repository.record.mockRejectedValue(new Error('x'));
      repository.recordFirstPortfolioPublished.mockRejectedValue(new Error('x'));
      await service.recordSubscriptionStarted(7, {
        stripeSubscriptionId: 'sub_9',
        plan_id: 'plus',
        billing_cycle: 'yearly',
        value: 1,
        is_trial: false,
      });
      await service.recordFirstPortfolioPublished(7, 44, 'portfolio-status');
      const [stripe, portfolio] = milestoneLines();
      expect(stripe.extraInfo).toMatchObject({ step: 'stripe-subscription', stripe_subscription_id: 'sub_9' });
      expect(portfolio.extraInfo).toMatchObject({ step: 'portfolio-status', portfolio_id: 44 });
    });
  });
});
