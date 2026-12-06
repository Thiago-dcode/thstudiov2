/**
 * UserReviewsRepository (scaffolded by `dbcli gen:module`, base by `gen:repo`) against a fake pg
 * client: the only boundary mocked is the DB client.
 */
const mockClient = {
  config: { client: 'postgres' },
  calls: [] as { sql: string; values: unknown[] }[],
  rows: [] as Record<string, unknown>[],
  query: async (sql: string, values: unknown[]) => {
    mockClient.calls.push({ sql, values });
    return { rows: mockClient.rows, rowCount: mockClient.rows.length };
  },
};
jest.mock('../../../../../../packages/database/dist/src/lib/client', () => ({
  __esModule: true,
  getClient: () => mockClient,
  initClient: jest.fn(),
  killClient: jest.fn(),
}));

import { Global, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { BaseRepository } from '@repo/database/repositories';
import { LLMService } from '@repo/backend-lib/services/llm-service';
import { consoleRequestService } from 'src/common/testing/console-logger';
import { RequestService } from 'src/common/services/request.service';
import { USER_REVIEW_COLUMNS } from './generated/user-reviews.repository.base';
import { UserReviewsModule } from './user-reviews.module';
import { UserReviewsRepository } from './user-reviews.repository';

/** `RequestService` is global in the app (ServicesModule); the isolated module needs the same. */
@Global()
@Module({
  providers: [{ provide: RequestService, useValue: consoleRequestService() }],
  exports: [RequestService],
})
class TestRequestServiceModule {}

const squash = (sql: string) => sql.replace(/\s+/g, ' ').trim();
const row = {
  id: 3,
  public_id: 'x',
  review: 'Great',
  rate: 5,
  user_id: 7,
  created_at: new Date(0),
  updated_at: new Date(0),
};

/** The select list of a `SELECT <cols> FROM ...` statement, as column names. */
const selectList = (sql: string) =>
  squash(sql)
    .replace(/^select\s+/i, '')
    .replace(/\s+from\s+.*$/i, '')
    .split(',')
    .map((c) => c.trim().replace(/"/g, ''));

describe('UserReviewsRepository', () => {
  beforeEach(() => {
    mockClient.calls = [];
    mockClient.rows = [];
  });

  it('AC-8/AC-11: extends BaseRepository and binds user_reviews', () => {
    const repo = new UserReviewsRepository();
    expect(repo).toBeInstanceOf(BaseRepository);
    expect((repo as unknown as { tableName: string }).tableName).toBe('user_reviews');
  });

  it('AC-8: findById(3) issues one select on user_reviews, where id = $1, with the default column list', async () => {
    mockClient.rows = [row];
    const result = await new UserReviewsRepository().findById(3);
    expect(mockClient.calls).toHaveLength(1);
    const { sql, values } = mockClient.calls[0]!;
    expect(squash(sql)).toMatch(/^select /i);
    expect(squash(sql)).toMatch(/ from "?user_reviews"? /i);
    expect(squash(sql)).toMatch(/where "?(user_reviews"?\.)?"?id"? = \$1/i);
    expect(values).toEqual([3]);
    expect(selectList(sql)).toEqual([...USER_REVIEW_COLUMNS]);
    expect(result).toEqual(row);
  });

  it('AC-8: findByPublicId("x") issues one select with where public_id = $1 and the default column list', async () => {
    mockClient.rows = [row];
    const result = await new UserReviewsRepository().findByPublicId('x');
    expect(mockClient.calls).toHaveLength(1);
    const { sql, values } = mockClient.calls[0]!;
    expect(squash(sql)).toMatch(/ from "?user_reviews"? /i);
    expect(squash(sql)).toMatch(/where "?(user_reviews"?\.)?"?public_id"? = \$1/i);
    expect(values).toEqual(['x']);
    expect(selectList(sql)).toEqual([...USER_REVIEW_COLUMNS]);
    expect(result).toEqual(row);
  });

  it('AC-8: a custom select replaces the default list', async () => {
    mockClient.rows = [{ id: 3 }];
    await new UserReviewsRepository().findById(3, ['user_reviews.id', 'user_reviews.rate']);
    expect(selectList(mockClient.calls[0]!.sql)).toEqual(['user_reviews.id', 'user_reviews.rate']);
  });

  it('AC-8: returns null when no row matches', async () => {
    await expect(new UserReviewsRepository().findById(404)).resolves.toBeNull();
    await expect(new UserReviewsRepository().findByPublicId('missing')).resolves.toBeNull();
  });

  it('AC-14: UserReviewsModule compiles in Nest DI and resolves UserReviewsRepository', async () => {
    // UserReviewsModule imports AiModule, whose LLMService factory builds a real OpenAI client
    // (throws "Missing credentials" without OPENAI_API_KEY). Stub the LLM boundary; this test is DI-only.
    const moduleRef = await Test.createTestingModule({ imports: [TestRequestServiceModule, UserReviewsModule] })
      .overrideProvider(LLMService)
      .useValue({})
      .compile();
    expect(moduleRef.get(UserReviewsRepository)).toBeInstanceOf(UserReviewsRepository);
    await moduleRef.close();
  });

  it('findPage: translation-aware, rate-filtered, newest first, paginated by the shared helper', async () => {
    mockClient.rows = [{ count: 0 }];
    await new UserReviewsRepository().findPage({
      rate: 4,
      operator: '>',
      lang: 'ES',
      pagination: { paginated: true, page: 2, per_page: 5 },
    });
    const main = squash(mockClient.calls[mockClient.calls.length - 1]!.sql);
    expect(main).toMatch(/COALESCE\(user_review_translations\.review, user_reviews\.review\)/);
    expect(main).toMatch(/user_review_translations\.lang = 'ES'/);
    // Public visibility: legit reviews by active, non-banned accounts with no pending deletion.
    expect(main).toMatch(/WHERE user_reviews\.is_valid = \$1 AND users\.is_active = \$2 AND users\.banned = \$3 AND users\.deletion_requested_at IS NULL/);
    expect(main).toMatch(/AND user_reviews\.rate > \$4/);
    expect(main).toMatch(/ORDER BY user_reviews\.created_at DESC/);
    expect(main).toMatch(/LIMIT 5 OFFSET 5$/);
    expect(mockClient.calls[mockClient.calls.length - 1]!.values).toEqual([true, true, false, 4]);
  });
});
