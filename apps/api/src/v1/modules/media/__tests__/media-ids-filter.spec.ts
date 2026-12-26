import type { Mock } from 'vitest';
import type { MediaIndexRequest } from '@repo/common-lib/types/media';
import type { QueryBuilder } from '@repo/database/queryBuilder';
import { RequestService } from 'src/common/services/request.service';
import { MediaRepository } from '../media.repository';

/**
 * `ids` narrows the owner's list; it must never widen it. It is AND-ed with `user_id` and the
 * tombstone clause, and names `media.id` because `search` joins `user_folders` (its own `id`).
 */
describe('MediaRepository.applyFilters — ids', () => {
    let query: { [K in 'where' | 'whereIn' | 'select' | 'orderBy' | 'whereGroup' | 'join']: Mock };

    beforeEach(() => {
        query = {
            where: vi.fn().mockReturnThis(),
            whereIn: vi.fn().mockReturnThis(),
            select: vi.fn().mockReturnThis(),
            orderBy: vi.fn().mockReturnThis(),
            whereGroup: vi.fn().mockReturnThis(),
            join: vi.fn().mockReturnThis(),
        };
    });

    /** `paginated` stays false so pagination short-circuits before it can touch the database. */
    const applyFilters = (filters: Partial<MediaIndexRequest>) =>
        new MediaRepository({ pagination: null } as unknown as RequestService).applyFilters(
            filters as MediaIndexRequest,
            query as unknown as QueryBuilder,
        );

    const idFilters = () => query.whereIn.mock.calls.filter(([column]) => column === 'media.id');

    it('AC-2/AC-6: keeps the owner and tombstone clauses and adds the qualified id list', async () => {
        await applyFilters({ user_id: 7, ids: [1, 2] });

        expect(query.where).toHaveBeenCalledWith('user_id', 7);
        expect(query.where).toHaveBeenCalledWith('media.requested_to_delete_at', 'IS', null);
        expect(idFilters()).toEqual([['media.id', [1, 2]]]);
    });

    it('AC-2: never groups the ids with the search OR group', async () => {
        await applyFilters({ user_id: 7, ids: [3], search: 'dusk' });

        expect(idFilters()).toEqual([['media.id', [3]]]);
        for (const [conditions] of query.whereGroup.mock.calls) {
            expect((conditions as unknown[][]).some(([column]) => column === 'media.id' || column === 'id')).toBe(false);
        }
    });

    it.each([{}, { ids: [] }])('AC-5: does not filter by id when ids is %p', async (filters: Partial<MediaIndexRequest>) => {
        await applyFilters({ user_id: 7, ...filters });

        expect(idFilters()).toEqual([]);
    });
});
