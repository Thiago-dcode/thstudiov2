import { RequestService } from 'src/common/services/request.service';
import { MediaRepository } from './media.repository';

const mockRaw = jest.fn();
jest.mock('@repo/database/facades', () => ({ Query: { raw: (...args: unknown[]) => mockRaw(...args) } }));

/** Per-folder counts have to answer the same question the media list does: same filters. */
describe('MediaRepository.countByFolders', () => {
  const setup = (rows: unknown[] = [], tree: { folder_id: number; root_id: number }[] | null = null) => {
    // By default every requested folder is just itself (no subfolders).
    mockRaw.mockReset().mockResolvedValue({ rows: tree ?? [50, 51, 52].map((folder_id) => ({ folder_id, root_id: folder_id })) });
    const wheres: unknown[][] = [];
    const chain: Record<string, jest.Mock> = {};
    chain.rawSelect = jest.fn().mockReturnValue(chain);
    chain.whereIn = jest.fn().mockReturnValue(chain);
    chain.groupBy = jest.fn().mockReturnValue(chain);
    chain.whereGroup = jest.fn().mockReturnValue(chain);
    chain.join = jest.fn().mockReturnValue(chain);
    chain.where = jest.fn((...args: unknown[]) => {
      wheres.push(args);
      return chain;
    });
    chain.get = jest.fn().mockResolvedValue(rows);
    const repository = new MediaRepository({ pagination: null } as unknown as RequestService);
    jest.spyOn(repository as never, 'query').mockReturnValue(chain as never);
    return { repository, chain, wheres };
  };

  it('reads nothing when there are no folders', async () => {
    const { repository, chain } = setup();

    await expect(repository.countByFolders(7, [], {})).resolves.toEqual(new Map());
    expect(mockRaw).not.toHaveBeenCalled();
    expect(chain.get).not.toHaveBeenCalled();
  });

  it('returns numeric subtree totals, omitting folders with no matches', async () => {
    const { repository, chain, wheres } = setup([
      { folder_id: 50, media_count: '3' },
      { folder_id: '51', media_count: 1 },
    ]);

    const counts = await repository.countByFolders(7, [50, 51, 52], {});

    expect(chain.whereIn).toHaveBeenCalledWith('folder_id', [50, 51, 52]);
    expect(chain.groupBy).toHaveBeenCalledWith('folder_id');
    expect(wheres).toContainEqual(['user_id', 7]);
    expect(counts).toEqual(new Map([
      [50, 3],
      [51, 1],
    ]));
  });

  it('rolls up each matching folder once, with a cycle-safe owner-scoped traversal', async () => {
    // 50 > 60 > 61, and 51 on its own: 61 (a grandchild) rolls up to 50.
    const { repository, chain } = setup(
      [
        { folder_id: 50, media_count: '1' },
        { folder_id: 60, media_count: '2' },
        { folder_id: 61, media_count: '4' },
        { folder_id: 51, media_count: '3' },
      ],
      [
        { folder_id: 50, root_id: 50 },
        { folder_id: 60, root_id: 50 },
        { folder_id: 61, root_id: 50 },
        { folder_id: 51, root_id: 51 },
      ],
    );

    const counts = await repository.countByFolders(7, [50, 51], {});

    expect(chain.whereIn).toHaveBeenCalledWith('folder_id', [50, 60, 61, 51]);
    expect(counts).toEqual(new Map([
      [50, 7],
      [51, 3],
    ]));
    const [sql, params] = mockRaw.mock.calls[0] as [string, unknown[]];
    expect(sql).toMatch(/WITH RECURSIVE tree\(folder_id, root_id\) AS/);
    expect(sql).toMatch(/WHERE user_id = \$1 AND id = ANY/);
    expect(sql).toMatch(/\bUNION\s+SELECT f\.id, t\.root_id/);
    expect(sql).toMatch(/f\.user_id = \$1/);
    expect(sql).not.toMatch(/\bUNION ALL\b|\bdepth\b/);
    expect(params).toEqual([7, [50, 51]]);
  });

  it('counts matching media below depth 64 without a recursive depth cutoff', async () => {
    const rootId = 100;
    const deepFolderId = 166;
    const tree = Array.from({ length: 67 }, (_, index) => ({
      folder_id: rootId + index,
      root_id: rootId,
    }));
    const { repository, chain } = setup(
      [
        { folder_id: rootId, media_count: '2' },
        { folder_id: deepFolderId, media_count: '4' },
      ],
      tree,
    );

    const counts = await repository.countByFolders(7, [rootId], {});

    expect(chain.whereIn).toHaveBeenCalledWith('folder_id', tree.map(({ folder_id }) => folder_id));
    expect(counts).toEqual(new Map([[rootId, 6]]));
    const [sql] = mockRaw.mock.calls[0] as [string];
    expect(sql).toMatch(/WITH RECURSIVE tree\(folder_id, root_id\) AS/);
    expect(sql).toMatch(/\bUNION\s+SELECT f\.id, t\.root_id/);
    expect(sql).not.toMatch(/\bdepth\b/);
  });

  it('keeps overlapping requested parent and child roots independent', async () => {
    const { repository, chain } = setup(
      [
        { folder_id: 50, media_count: '1' },
        { folder_id: 60, media_count: '2' },
        { folder_id: 61, media_count: '4' },
      ],
      [
        { folder_id: 50, root_id: 50 },
        { folder_id: 60, root_id: 50 },
        { folder_id: 61, root_id: 50 },
        { folder_id: 60, root_id: 60 },
        { folder_id: 61, root_id: 60 },
      ],
    );

    const counts = await repository.countByFolders(7, [50, 60], {});

    expect(chain.whereIn).toHaveBeenCalledWith('folder_id', [50, 60, 61]);
    expect(counts).toEqual(new Map([
      [50, 7],
      [60, 6],
    ]));
  });

  it('returns no counts when requested folders have no owner-scoped tree', async () => {
    const { repository, chain } = setup([], []);

    await expect(repository.countByFolders(7, [999], {})).resolves.toEqual(new Map());
    expect(chain.get).not.toHaveBeenCalled();
  });

  it('applies the same visibility and list filters while overriding owner, folder and paging filters', async () => {
    const { repository, chain, wheres } = setup();

    await repository.countByFolders(7, [50], {
      search: 'sunset',
      media_type: 'IMAGE',
      completed: true,
      user_id: 999,
      folder_id: 42,
      paginated: true,
      page: 4,
    });

    expect(chain.get).toHaveBeenCalledTimes(1);
    expect(mockRaw).toHaveBeenCalledTimes(1);
    expect(chain.whereGroup).toHaveBeenCalledWith(expect.arrayContaining([
      ['user_folders.name', 'ILIKE', '%sunset%', 'orWhere'],
    ]));
    expect(chain.join).toHaveBeenCalledWith('folder_id', 'user_folders', 'id', 'LEFT');
    expect(wheres).toContainEqual(['media_type', 'IMAGE']);
    expect(wheres).toContainEqual(['completed_at', 'IS NOT', null]);
    expect(wheres).toContainEqual(['media.requested_to_delete_at', 'IS', null]);
    expect(wheres).toContainEqual(['user_id', 7]);
    expect(wheres).not.toContainEqual(['user_id', 999]);
    expect(wheres).not.toContainEqual(['folder_id', 42]);
  });
});

describe('MediaRepository.moveToFolder', () => {
  const setup = (rowCount: number) => {
    const wheres: unknown[][] = [];
    const chain: Record<string, jest.Mock> = {};
    chain.whereIn = jest.fn((...args: unknown[]) => {
      wheres.push(['IN', ...args]);
      return chain;
    });
    chain.where = jest.fn((...args: unknown[]) => {
      wheres.push(args);
      return chain;
    });
    chain.update = jest.fn().mockResolvedValue({ rowCount });
    const repository = new MediaRepository({ pagination: null } as unknown as RequestService);
    jest.spyOn(repository as never, 'query').mockReturnValue(chain as never);
    return { repository, chain, wheres };
  };

  it('only touches the given media of that user, and reports how many moved', async () => {
    const { repository, chain, wheres } = setup(2);

    await expect(repository.moveToFolder(7, [5, 6, 999], 42)).resolves.toBe(2);
    expect(wheres).toContainEqual(['IN', 'id', [5, 6, 999]]);
    expect(wheres).toContainEqual(['user_id', 7]);
    expect(chain.update).toHaveBeenCalledWith(['folder_id'], [42]);
  });

  it('writes nothing for an empty list', async () => {
    const { repository, chain } = setup(0);

    await expect(repository.moveToFolder(7, [], 42)).resolves.toBe(0);
    expect(chain.update).not.toHaveBeenCalled();
  });
});
