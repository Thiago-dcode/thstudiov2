import type { MockInstance } from 'vitest';
vi.mock('@repo/payments/services/payment-service/stripe', () => ({
  stripe: {},
  stripeWebhookSecret: '',
}));

import { Query } from '@repo/database/facades';
import { CollectionRepository } from '../../collections/collection.repository';
import { UserMilestonesRepository } from '../user-milestones.repository';

const squash = (sql: string) => sql.replace(/\s+/g, ' ');

describe('UserMilestonesRepository.recordFirstCollectionCreated (AC-7)', () => {
  let raw: MockInstance;
  beforeEach(() => {
    raw = vi.spyOn(Query, 'raw').mockResolvedValue([[{ id: 1 }]] as never);
  });
  afterEach(() => vi.restoreAllMocks());

  const run = async () => {
    const repo = new UserMilestonesRepository();
    const result = await repo.recordFirstCollectionCreated(7, 55);
    const [sql, binds] = raw.mock.calls[0] as [string, unknown[]];
    return { result, sql: squash(sql), binds };
  };

  it('AC-7: the statement embeds the shared listed-collection predicate verbatim', async () => {
    const { sql } = await run();
    expect(sql).toContain(squash(CollectionRepository.LISTED_COLLECTION_PREDICATE));
  });

  it('AC-7: scopes by owner and collection, aliases the collection as c, conflict-safe, returns id', async () => {
    const { sql } = await run();
    expect(sql).toContain('c.user_id = $1');
    expect(sql).toContain('c.id = $2');
    expect(sql).toContain('ON CONFLICT (user_id, key) DO NOTHING');
    expect(sql).toContain('RETURNING id');
    expect(sql).toMatch(/FROM collections c\b/);
    expect(sql).toContain('hours_since_signup');
    expect(sql).toContain('artwork_count');
  });

  it('AC-7: binds [userId, collectionId, key] and inlines no value', async () => {
    const { binds, sql } = await run();
    expect(binds).toEqual([7, 55, 'first_collection_created']);
    expect(sql).not.toContain('first_collection_created');
    expect(sql).not.toMatch(/user_id = 7\b/);
  });

  it('AC-7: resolves true when a row was inserted (array result shape)', async () => {
    const { result } = await run();
    expect(result).toBe(true);
  });

  it('AC-7: resolves true for the { rows } result shape too', async () => {
    raw.mockResolvedValue({ rows: [{ id: 9 }] } as never);
    await expect(new UserMilestonesRepository().recordFirstCollectionCreated(7, 55)).resolves.toBe(true);
  });

  it('AC-7: resolves false when nothing was returned (predicate miss or conflict)', async () => {
    raw.mockResolvedValue([[]] as never);
    await expect(new UserMilestonesRepository().recordFirstCollectionCreated(7, 55)).resolves.toBe(false);
    raw.mockResolvedValue({ rows: [] } as never);
    await expect(new UserMilestonesRepository().recordFirstCollectionCreated(7, 55)).resolves.toBe(false);
  });
});
