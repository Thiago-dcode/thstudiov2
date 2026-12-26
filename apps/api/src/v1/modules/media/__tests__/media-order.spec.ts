import type { Mock } from 'vitest';
import type { MediaIndexRequest } from '@repo/common-lib/types/media';
import type { QueryBuilder } from '@repo/database/queryBuilder';
import { RequestService } from 'src/common/services/request.service';
import { MediaRepository } from '../media.repository';
import { MediaService } from '../media.service';

const mockDbQuery = vi.fn();
vi.mock('../../../../../../../packages/database/src/lib/client', async () => ({
    ...(await vi.importActual<any>('../../../../../../../packages/database/src/lib/client')),
    getClient: () => ({
        config: { client: 'postgres', settings: {} },
        query: (...args: unknown[]) => mockDbQuery(...args),
    }),
}));

/**
 * Pagination appends `id DESC` as a tiebreaker. The requested sort has to be pushed before it, or
 * the list is ordered by id alone and `order_by` silently does nothing.
 */
describe('MediaRepository.applyFilters — order', () => {
    let repository: MediaRepository;
    let query: {
        [K in 'where' | 'select' | 'orderBy' | 'whereGroup' | 'count' | 'limit' | 'offset']: Mock;
    };

    beforeEach(() => {
        query = {
            where: vi.fn().mockReturnThis(),
            select: vi.fn().mockReturnThis(),
            orderBy: vi.fn().mockReturnThis(),
            whereGroup: vi.fn().mockReturnThis(),
            count: vi.fn().mockResolvedValue(0),
            limit: vi.fn().mockReturnThis(),
            offset: vi.fn().mockReturnThis(),
        };
        repository = new MediaRepository({ pagination: null } as unknown as RequestService);
    });

    const orderCalls = async (filters: Partial<MediaIndexRequest>) => {
        await repository.applyFilters(
            { paginated: true, ...filters } as MediaIndexRequest,
            query as unknown as QueryBuilder,
        );
        return query.orderBy.mock.calls;
    };

    it('defaults to newest created first, ahead of the id tiebreaker', async () => {
        expect(await orderCalls({})).toEqual([
            ['created_at', 'DESC', {}],
            ['id', 'DESC'],
        ]);
    });

    it('honours the requested column and direction', async () => {
        expect(await orderCalls({ order_by: 'created_at', order: 'ASC' })).toEqual([
            ['created_at', 'ASC', {}],
            ['id', 'DESC'],
        ]);
    });

    it('puts never-generated media first when ordering by seo_generated_at oldest first', async () => {
        expect(await orderCalls({ order_by: 'seo_generated_at', order: 'ASC' })).toEqual([
            ['seo_generated_at', 'ASC', { nulls: 'FIRST' }],
            ['id', 'DESC'],
        ]);
    });

    it('puts never-generated media last when ordering by seo_generated_at newest first', async () => {
        expect(await orderCalls({ order_by: 'seo_generated_at', order: 'DESC' })).toEqual([
            ['seo_generated_at', 'DESC', { nulls: 'LAST' }],
            ['id', 'DESC'],
        ]);
    });
});

describe('owner folder-media row bounds', () => {
    const filters = { user_id: 7, folder_id: [42], blocked: false, completed: true, is_active: true };
    const matches = Array.from({ length: 130 }, (_, i) => ({ id: 130 - i, url: `media/${130 - i}` }));

    beforeEach(() => {
        mockDbQuery.mockReset().mockImplementation((sql: string) => {
            if (/^SELECT count\(/i.test(sql)) return { rows: [{ count: String(matches.length) }] };
            const limit = Number(/\bLIMIT (\d+)/i.exec(sql)?.[1] ?? matches.length);
            const offset = Number(/\bOFFSET (\d+)/i.exec(sql)?.[1] ?? 0);
            return { rows: matches.slice(offset, offset + limit) };
        });
    });

    it.each([45, 125])('limits to %i in the ordered SQL before formatting and signing', async (limit: number) => {
        const context = { pagination: null, log: vi.fn() } as unknown as RequestService;
        const repository = new MediaRepository(context);
        const format = vi.spyOn(repository as never, 'formatMedia');
        const getAsset = vi.fn((path: string) => Promise.resolve(`signed:${path}`));
        const service = new MediaService(repository, {} as never, context, {} as never, { getAsset } as never,
            {} as never, {} as never, {} as never);

        const media = await service.findAll(filters, { maxRows: limit });

        expect(mockDbQuery).toHaveBeenCalledTimes(1);
        const [sql] = mockDbQuery.mock.calls[0] as [string];
        expect(sql.replace(/\s+/g, ' ').trim()).toContain(`ORDER BY media.created_at DESC, media.id DESC LIMIT ${limit}`);
        expect(sql).not.toMatch(/\bCOUNT\(|\bOFFSET\b|collection_media|portfolio_media|media_categories/i);
        expect(format).toHaveBeenCalledTimes(limit);
        const expected = matches.slice(0, limit);
        expect(getAsset.mock.calls).toEqual(expected.map(({ url }) => [url]));
        expect(media.map(({ id }) => id)).toEqual(expected.map(({ id }) => id));
        expect(context.pagination).toBeNull();
    });

    it('uses the requested page and its full count, not the prefill bound, when paginated', async () => {
        const context = { pagination: null } as unknown as RequestService;
        const repository = new MediaRepository(context);
        const media = await repository.getAll({ ...filters, paginated: true, page: 2, per_page: 5 }, { maxRows: 1 });

        expect(mockDbQuery).toHaveBeenCalledTimes(2);
        expect(media.map(({ id }) => id)).toEqual(matches.slice(5, 10).map(({ id }) => id));
        expect(context.pagination).toMatchObject({ current_page: 2, per_page: 5, total_count: 130, last_page: 26 });
    });
});
