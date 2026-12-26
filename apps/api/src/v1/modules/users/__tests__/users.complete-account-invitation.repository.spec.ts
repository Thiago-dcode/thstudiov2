import type { Mock } from 'vitest';
vi.mock('@repo/database/facades', () => ({
  Query: { table: vi.fn(), raw: vi.fn() },
}));

import { Query } from '@repo/database/facades';
import type { CreateUserInput, UpdateUserInput } from '@repo/common-lib/types/user';
import { UserRepository } from '../users.repository';

const STEP_DAYS = [1, 7, 14] as const;
const MIN_GAP = 3;

/** Collapses whitespace so assertions don't depend on the query's indentation. */
const flat = (sql: string) => sql.replace(/\s+/g, ' ').trim();

/** Postgres rejects a bind array that doesn't match the placeholders, so they must be exactly $1..$n. */
const expectPlaceholdersMatch = (sql: string, bindings: unknown[]) => {
  const used = new Set([...sql.matchAll(/\$(\d+)/g)].map((m) => Number(m[1])));
  expect([...used].sort((a, b) => a - b)).toEqual(bindings.map((_, i) => i + 1));
};

/** Every eligibility piece of AC-3, as SQL fragments (alias-agnostic where it matters). */
const expectEligibility = (sql: string) => {
  const s = flat(sql);
  expect(s).toMatch(/\bu\.banned = false\b/);
  expect(s).toMatch(/\bu\.is_active = true\b/);
  expect(s).toMatch(/\bu\.deletion_requested_at IS NULL\b/);
  expect(s).toMatch(/\bu\.email_validated = true\b/);
  // Artist role via the roles table, bound (never inlined).
  expect(s).toMatch(/\broles\b/);
  expect(s).not.toMatch(/'ARTIST'/);
  // Any portfolio / any collection excludes: NOT EXISTS with no is_active filter on the portfolio.
  expect(s).toMatch(/NOT EXISTS \(SELECT 1 FROM portfolios \w+ WHERE \w+\.user_id = u\.id\)/);
  expect(s).toMatch(/NOT EXISTS \(SELECT 1 FROM collections \w+ WHERE \w+\.user_id = u\.id\)/);
  // Opt-out matched by email with notifications = false.
  expect(s).toMatch(/NOT EXISTS \( SELECT 1 FROM email_preferences (\w+) WHERE \1\.email = u\.email AND \1\.notifications = false \)/);
  expect(s).toMatch(/u\.complete_account_invitation_count < 3/);
};

describe('UserRepository complete-account-invitation queries', () => {
  const raw = Query.raw as Mock;
  const repository = new UserRepository({} as never);

  beforeEach(() => {
    raw.mockReset();
  });

  describe('findDueForCompleteAccountInvitation', () => {
    beforeEach(() => {
      raw.mockResolvedValue({ rows: [] });
    });

    it('AC-3: filters on every eligibility predicate and binds the ARTIST role', async () => {
      await repository.findDueForCompleteAccountInvitation(STEP_DAYS, MIN_GAP, 200);

      const [sql, bindings] = raw.mock.calls[0];
      expectEligibility(sql);
      expect(bindings).toContain('ARTIST');
      // The role placeholder is the one compared against roles.name.
      const roleIndex = (bindings as unknown[]).indexOf('ARTIST') + 1;
      expect(flat(sql)).toMatch(new RegExp(`\\w+\\.name(::text)? = \\$${roleIndex}\\b`));
    });

    it('AC-3: a portfolio of any state excludes the user (no is_active on the portfolio subquery)', async () => {
      await repository.findDueForCompleteAccountInvitation(STEP_DAYS, MIN_GAP, 200);

      const [sql] = raw.mock.calls[0];
      const portfolioSub = flat(sql).match(/FROM portfolios [^)]*\)/)?.[0] ?? '';
      expect(portfolioSub).not.toBe('');
      expect(portfolioSub).not.toMatch(/is_active/);
    });

    it('AC-4: windows are day offsets on the DB clock (1 / 7 / 14 by count) plus the min-gap for count >= 1', async () => {
      await repository.findDueForCompleteAccountInvitation(STEP_DAYS, MIN_GAP, 200);

      const [sql, bindings] = raw.mock.calls[0];
      const s = flat(sql);
      const ph = (value: number) => `\\$${(bindings as unknown[]).indexOf(value) + 1}`;
      const started = 'u\\.complete_account_invitation_started_at::date';
      const today = 'LOCALTIMESTAMP::date';

      expect(bindings).toEqual(expect.arrayContaining([1, 7, 14, 3]));
      expect(s).toMatch(new RegExp(`WHEN 0 THEN ${started} <= ${today} - ${ph(1)}(::int)?`));
      expect(s).toMatch(new RegExp(`WHEN 1 THEN ${started} <= ${today} - ${ph(7)}(::int)?`));
      expect(s).toMatch(new RegExp(`WHEN 2 THEN ${started} <= ${today} - ${ph(14)}(::int)?`));
      // count = 3 (or anything else) is never due.
      expect(s).toMatch(/ELSE false END/);
      expect(s).toMatch(
        new RegExp(
          `\\(u\\.complete_account_invitation_count = 0 OR u\\.complete_account_invitation_sent_at::date <= ${today} - ${ph(3)}(::int)?\\)`,
        ),
      );
      // Never a JS Date: no timestamp bound.
      expect((bindings as unknown[]).some((b) => b instanceof Date)).toBe(false);
      expect(s).not.toMatch(/NOW\(\)/i);
    });

    it('AC-5: orders by started_at, id and binds the limit; placeholder count matches the bindings', async () => {
      await repository.findDueForCompleteAccountInvitation(STEP_DAYS, MIN_GAP, 200);

      const [sql, bindings] = raw.mock.calls[0];
      const s = flat(sql);
      expect(s).toMatch(/ORDER BY u\.complete_account_invitation_started_at ASC, u\.id ASC/);
      const limitIndex = (bindings as unknown[]).lastIndexOf(200) + 1;
      expect(limitIndex).toBeGreaterThan(0);
      expect(s).toMatch(new RegExp(`LIMIT \\$${limitIndex}$`));
      expectPlaceholdersMatch(sql, bindings);
    });

    it('AC-5: maps one row per user to { id, step = count + 1 }', async () => {
      raw.mockResolvedValue({
        rows: [
          { id: 4, count: 0 },
          { id: '9', count: '1' },
          { id: 12, count: 2 },
        ],
      });

      await expect(repository.findDueForCompleteAccountInvitation(STEP_DAYS, MIN_GAP, 200)).resolves.toEqual([
        { id: 4, step: 1 },
        { id: 9, step: 2 },
        { id: 12, step: 3 },
      ]);
      // Only the current count is selected, so a user can only come back once per run.
      const [sql] = raw.mock.calls[0];
      expect(flat(sql)).toMatch(/^SELECT u\.id, u\.complete_account_invitation_count AS count FROM users u/);
    });
  });

  describe('getCompleteAccountInvitationState', () => {
    it('AC-7: reads each predicate piece and previous_sent_at as text; placeholders match', async () => {
      raw.mockResolvedValue({
        rows: [
          {
            count: '1',
            account_eligible: true,
            has_portfolio: false,
            has_collection: false,
            notifications_opted_out: false,
            due: true,
            previous_sent_at: '2026-11-20 15:00:01.123456',
            email: 'ana@example.com',
            name: null,
            language: 'ES',
          },
        ],
      });

      await expect(repository.getCompleteAccountInvitationState(7, STEP_DAYS, MIN_GAP)).resolves.toEqual({
        count: 1,
        account_eligible: true,
        has_portfolio: false,
        has_collection: false,
        notifications_opted_out: false,
        due: true,
        previous_sent_at: '2026-11-20 15:00:01.123456',
        email: 'ana@example.com',
        name: null,
        language: 'ES',
      });

      const [sql, bindings] = raw.mock.calls[0];
      const s = flat(sql);
      expect(s).toMatch(/complete_account_invitation_sent_at::text AS previous_sent_at/);
      expect(s).toMatch(/WHERE u\.id = \$1$/);
      expect(bindings[0]).toBe(7);
      expect(bindings).toContain('ARTIST');
      expectPlaceholdersMatch(sql, bindings);
    });

    it('AC-7: returns null for a missing user', async () => {
      raw.mockResolvedValue({ rows: [] });
      await expect(repository.getCompleteAccountInvitationState(7, STEP_DAYS, MIN_GAP)).resolves.toBeNull();
    });
  });

  describe('claimCompleteAccountInvitationStep', () => {
    it('AC-8: conditional UPDATE on count = step - 1 with the full eligible + due predicate, stamping sent_at on the DB clock', async () => {
      raw.mockResolvedValue({ rows: [{ id: 7 }] });

      await expect(repository.claimCompleteAccountInvitationStep(7, 2, STEP_DAYS, MIN_GAP)).resolves.toBe(true);

      const [sql, bindings] = raw.mock.calls[0];
      const s = flat(sql);
      expect(s).toMatch(/^UPDATE users u SET/);
      expect(s).toMatch(/complete_account_invitation_count = u\.complete_account_invitation_count \+ 1/);
      expect(s).toMatch(/complete_account_invitation_sent_at = LOCALTIMESTAMP/);
      // started_at is never written.
      expect(s).not.toMatch(/complete_account_invitation_started_at =/);
      expect(s).toMatch(/WHERE u\.id = \$1/);
      const stepIndex = (bindings as unknown[]).indexOf(2) + 1;
      expect(stepIndex).toBe(2);
      expect(s).toMatch(/u\.complete_account_invitation_count = \$2(::int)? - 1/);
      expectEligibility(sql);
      expect(s).toMatch(/WHEN 0 THEN .*WHEN 1 THEN .*WHEN 2 THEN/);
      expect(s).toMatch(/RETURNING/);
      expect(bindings).toEqual(expect.arrayContaining([7, 2, 1, 7, 14, 3, 'ARTIST']));
      expectPlaceholdersMatch(sql, bindings);
    });

    it('AC-8: zero updated rows means the claim was lost', async () => {
      raw.mockResolvedValue({ rows: [] });
      await expect(repository.claimCompleteAccountInvitationStep(7, 1, STEP_DAYS, MIN_GAP)).resolves.toBe(false);
    });
  });

  describe('releaseCompleteAccountInvitationStep', () => {
    it('AC-10: restores count = step - 1 and sent_at from the bound text via ::timestamp, only while count = step', async () => {
      raw.mockResolvedValue({ rows: [{ id: 7 }] });
      const previous = '2026-11-20 15:00:01.123456';

      await expect(repository.releaseCompleteAccountInvitationStep(7, 2, previous)).resolves.toBe(true);

      const [sql, bindings] = raw.mock.calls[0];
      const s = flat(sql);
      expect(bindings).toEqual([7, 2, previous]);
      expect(s).toMatch(/complete_account_invitation_count = \$2(::int)? - 1/);
      expect(s).toMatch(/complete_account_invitation_sent_at = \$3::timestamp\b/);
      expect(s).toMatch(/WHERE (u\.)?id = \$1 AND (u\.)?complete_account_invitation_count = \$2\b/);
      expect(s).not.toMatch(/complete_account_invitation_started_at =/);
      expectPlaceholdersMatch(sql, bindings);
    });

    it('AC-10: a release that matched no row reports false', async () => {
      raw.mockResolvedValue({ rows: [] });
      await expect(repository.releaseCompleteAccountInvitationStep(7, 2, 'x')).resolves.toBe(false);
    });
  });

  describe('CreateUserInput contract', () => {
    it('AC-2: CreateUserInput / UpdateUserInput reject the drip columns (enforced by the @ts-expect-error lines under tsc)', () => {
      const base = {} as CreateUserInput;
      // @ts-expect-error drip state is set by DB defaults only
      const a: CreateUserInput = { ...base, complete_account_invitation_started_at: new Date() };
      // @ts-expect-error drip state is set by DB defaults only
      const b: CreateUserInput = { ...base, complete_account_invitation_sent_at: new Date() };
      // @ts-expect-error drip state is set by DB defaults only
      const c: CreateUserInput = { ...base, complete_account_invitation_count: 0 };
      // @ts-expect-error drip state is never part of a user update
      const d: UpdateUserInput = { complete_account_invitation_count: 1 };
      expect([a, b, c, d]).toHaveLength(4);
    });
  });
});
