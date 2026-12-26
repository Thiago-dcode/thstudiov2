import type { MediaIndexRequest } from '@repo/common-lib/types/media';
import { RequestService } from 'src/common/services/request.service';
import { MediaRepository } from '../media.repository';

const mockDbQuery = vi.fn();
vi.mock('../../../../../../../packages/database/src/lib/client', async () => ({
    ...(await vi.importActual<any>('../../../../../../../packages/database/src/lib/client')),
    getClient: () => ({
        config: { client: 'postgres', settings: {} },
        query: (...args: unknown[]) => mockDbQuery(...args),
    }),
}));

/**
 * The SQL the real QueryBuilder emits for an owner list narrowed by `ids` (the database client is
 * the only mock). Proves at the statement level that the id list is AND-ed with the owner and the
 * tombstone clause, and never lands inside the search OR group, so it can only narrow the scope.
 */
describe('MediaRepository.getAll — ids SQL', () => {
    const OWNER = 7;

    beforeEach(() => {
        mockDbQuery.mockReset().mockResolvedValue({ rows: [] });
    });

    const run = async (filters: Partial<MediaIndexRequest>) => {
        const repository = new MediaRepository({ pagination: null } as unknown as RequestService);
        const result = await repository.getAll(filters as MediaIndexRequest);
        expect(mockDbQuery).toHaveBeenCalledTimes(1);
        const [sql, values] = mockDbQuery.mock.calls[0] as [string, unknown[]];
        const flat = sql.replace(/\s+/g, ' ').trim();
        const where = flat.slice(flat.search(/\bWHERE\b/));
        return { result, sql: flat, where, values };
    };

    /** `$n` positions of each bound value, so clauses can be matched to their parameters. */
    const position = (values: unknown[], value: unknown) => `\\$${values.indexOf(value) + 1}`;

    it('AC-2/AC-6: AND-s user_id, the tombstone clause and media.id IN (...)', async () => {
        const { where, values } = await run({
            user_id: OWNER,
            ids: [501, 902],
            with_categories: true,
            with_usage_counts: true,
        });

        expect(values).toEqual(expect.arrayContaining([OWNER, 501, 902]));
        expect(where).toMatch(/media\.requested_to_delete_at IS NULL/i);
        expect(where).toMatch(new RegExp(`\\buser_id = ${position(values, OWNER)}\\b`));
        expect(where).toMatch(
            new RegExp(`AND media\\.id IN \\(${position(values, 501)}, ?${position(values, 902)}\\)`, 'i'),
        );
        // Nothing in the WHERE is OR-ed with the owner or the id list.
        expect(where).not.toMatch(/\bOR\b/i);
    });

    it('AC-2: with a search term the ids stay outside the OR group', async () => {
        const { where, values } = await run({ user_id: OWNER, ids: [501], search: 'dusk' });

        // The search group is parenthesised; the id list follows it with a top-level AND.
        const idClause = new RegExp(`\\) AND [^()]*\\bmedia\\.id IN \\(${position(values, 501)}\\)`, 'i');
        const ownerClause = new RegExp(`\\) AND [^()]*\\buser_id = ${position(values, OWNER)}`, 'i');
        expect(where).toMatch(idClause);
        expect(where).toMatch(ownerClause);
        // Only the search columns are OR-ed.
        const orTerms = where.match(/\bOR\s+[\w.]+/gi) ?? [];
        expect(orTerms.length).toBeGreaterThan(0);
        for (const term of orTerms) expect(term).not.toMatch(/media\.id|user_id/i);
    });

    it('AC-2: foreign-only ids yield an empty list, not an error', async () => {
        mockDbQuery.mockResolvedValue({ rows: [] });

        const { result } = await run({ user_id: OWNER, ids: [999] });

        expect(result).toEqual([]);
    });

    it('AC-1: the owner read still selects location, categories and usage counts', async () => {
        const { sql } = await run({
            user_id: OWNER,
            ids: [501],
            with_categories: true,
            with_usage_counts: true,
        });

        expect(sql).toMatch(/AS categories/i);
        expect(sql).toMatch(/collections_count/i);
        expect(sql).toMatch(/portfolios_count/i);
        expect(sql).toMatch(/locations/i);
    });

    it('AC-5: without ids the statement has no media.id IN clause', async () => {
        const { where } = await run({ user_id: OWNER });

        expect(where).not.toMatch(/media\.id IN/i);
    });
});
