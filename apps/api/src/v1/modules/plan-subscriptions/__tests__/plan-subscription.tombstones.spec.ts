import type { Mock } from 'vitest';
vi.mock('@repo/payments/services/payment-service/stripe', () => ({ stripe: {}, stripeWebhookSecret: '' }));
vi.mock('@repo/payments/services/payment-service/paypal', () => ({ paypal: {} }));

const mockTable = vi.fn();
vi.mock('@repo/database/facades', () => ({ Query: { table: (...args: unknown[]) => mockTable(...args) } }));

import { JOB_ON_SUBSCRIPTION_CHANGES } from '@repo/common-lib/constants/queues';
import { RequestService } from 'src/common/services/request.service';
import { PlanSubscriptionProcessor } from '../plan-subscription.processor';
import { runHandler } from 'src/common/testing/message-job';

type StoredMedia = {
  id: number;
  requested_to_delete_at: Date | null;
  blocked_at: Date | null;
  bytes: number;
  thumbnail_bytes: number;
  previews_bytes: number;
  video_preview_bytes: number;
  is_active: boolean;
  updated_at: Date;
};

type Scenario = {
  userStorageMb: number;
  limitMb: number;
  blockedBytes: number;
  media: StoredMedia[];
};

const runScenario = async (scenario: Scenario) => {
  const calls: {
    table: string;
    wheres: unknown[][];
    whereIns: unknown[][];
    selected: unknown;
    updates: unknown[][];
  }[] = [];
  mockTable.mockImplementation((table: string) => {
    const call = { table, wheres: [] as unknown[][], whereIns: [] as unknown[][], selected: undefined as unknown, updates: [] as unknown[][] };
    calls.push(call);
    const query: Record<string, Mock> = {};
    query.select = vi.fn((columns: unknown) => { call.selected = columns; return query; });
    query.rawSelect = vi.fn(() => query);
    query.where = vi.fn((...args: unknown[]) => { call.wheres.push(args); return query; });
    query.whereIn = vi.fn((...args: unknown[]) => { call.whereIns.push(args); return query; });
    query.orderBy = vi.fn(() => query);
    query.softDeletes = vi.fn(() => query);
    query.first = vi.fn().mockResolvedValue({ blocked_bytes: String(scenario.blockedBytes) });
    query.get = vi.fn(async () => {
      if (table !== 'media') return [];
      const deletionGuarded = call.wheres.some((where) => where[0] === 'requested_to_delete_at');
      const blockedFilter = call.wheres.find((where) => where[0] === 'blocked_at');
      return scenario.media.filter((item) => {
        if (deletionGuarded && item.requested_to_delete_at !== null) return false;
        if (blockedFilter?.length === 2 && blockedFilter[1] === null && item.blocked_at !== null) return false;
        if (blockedFilter?.length === 3 && blockedFilter[1] === '!=' && item.blocked_at === null) return false;
        return true;
      });
    });
    query.count = vi.fn().mockResolvedValue(0);
    query.update = vi.fn((...args: unknown[]) => {
      call.updates.push(args);
      return Promise.resolve({ rowCount: 1 });
    });
    return query;
  });

  const plan = {
    id: 9,
    name: 'Pro',
    storage_limit_mb: scenario.limitMb,
    max_portfolios: -1,
    max_collections: -1,
    max_services: -1,
  };
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), critical: vi.fn(), success: vi.fn() };
  const processor = new PlanSubscriptionProcessor(
    { log: () => logger, traceCarrier: () => ({ id: () => 'quota-tombstone-trace' }) } as unknown as RequestService,
    { findUserActivePlan: vi.fn().mockResolvedValue(plan) } as never,
    {
      findOneByUserId: vi.fn().mockResolvedValue({
        storage_used_mb: scenario.userStorageMb,
        portfolios_count: 0,
        collections_count: 0,
        services_count: 0,
      }),
    } as never,
    { deleteManyCached: vi.fn().mockResolvedValue(undefined) } as never,
    {} as never,
    {} as never,
    { emit: vi.fn() } as never,
  );
  const job = {
    id: 'quota-change',
    name: JOB_ON_SUBSCRIPTION_CHANGES,
    data: {
      id: 7,
      email: 'owner@example.invalid',
      name: 'Owner',
      surname: 'Artist',
      prevPlanId: plan.id,
      prevPlanName: plan.name,
      prevPlanBasePrice: 10,
    },
    attemptsMade: 0,
    opts: { attempts: 3 },
  };

  await runHandler(processor, job as never);
  return { calls, logger };
};

const media = (id: number, tombstone: boolean, blocked: boolean, mb: number): StoredMedia => ({
  id,
  requested_to_delete_at: tombstone ? new Date('2026-12-01T00:00:00.000Z') : null,
  blocked_at: blocked ? new Date('2026-12-01T00:00:00.000Z') : null,
  bytes: mb * 1024 * 1024,
  thumbnail_bytes: 0,
  previews_bytes: 0,
  video_preview_bytes: 0,
  is_active: true,
  updated_at: new Date('2026-12-01T00:00:00.000Z'),
});

describe('plan subscription quota and tombstones', () => {
  beforeEach(() => {
    mockTable.mockReset();
  });
  afterEach(() => vi.restoreAllMocks());

  it('AC-16: physical storage overage may block live media, but never selects tombstones as candidates', async () => {
    const { calls } = await runScenario({
      userStorageMb: 2,
      limitMb: 1,
      blockedBytes: 0,
      media: [media(90, true, false, 1.5), media(91, false, false, 1.5)],
    });

    const selection = calls.find((call) => call.table === 'media' && Array.isArray(call.selected));
    const update = calls.find((call) => call.table === 'media' && call.whereIns.length > 0);
    expect(selection?.wheres).toContainEqual(['requested_to_delete_at', 'IS', null]);
    expect(update?.whereIns).toEqual([['id', [91]]]);
    expect(update?.wheres).toContainEqual(['requested_to_delete_at', 'IS', null]);
  });

  it('AC-16: unblocking candidates also exclude tombstones even though their bytes remain in blocked storage totals', async () => {
    const { calls } = await runScenario({
      userStorageMb: 2.5,
      limitMb: 1,
      blockedBytes: 2 * 1024 * 1024,
      media: [media(90, true, true, 1.5), media(91, false, true, 0.5)],
    });

    const selection = calls.find((call) => call.table === 'media' && Array.isArray(call.selected));
    const update = calls.find((call) => call.table === 'media' && call.whereIns.length > 0);
    expect(selection?.wheres).toContainEqual(['requested_to_delete_at', 'IS', null]);
    expect(update?.whereIns).toEqual([['id', [91]]]);
    expect(update?.wheres).toContainEqual(['requested_to_delete_at', 'IS', null]);
  });
});
