import { RequestService } from 'src/common/services/request.service';
import { MediaRepository } from '../../media/media.repository';
import { UserFoldersRepository } from '../user-folders.repository';

const mockRaw = vi.fn();
vi.mock('@repo/database/facades', () => ({ Query: { raw: (...args: unknown[]) => mockRaw(...args) } }));

const USER_ID = 7;
const FOLDER_ID = 42;

const sqlOf = () => {
  const [sql, params] = mockRaw.mock.calls[0] as [string, unknown[]];
  return { sql: sql.replace(/\s+/g, ' '), params };
};

/** A query builder recording its `where`/`whereIn` calls. */
const makeChain = (updateResult: unknown = { rowCount: 0 }, deleteResult = true) => {
  const chain = {
    wheres: [] as unknown[][],
    whereIns: [] as unknown[][],
    where: vi.fn((...args: unknown[]) => {
      chain.wheres.push(args.length === 2 ? [args[0], '=', args[1]] : args);
      return chain;
    }),
    whereIn: vi.fn((...args: unknown[]) => {
      chain.whereIns.push(args);
      return chain;
    }),
    update: vi.fn().mockResolvedValue(updateResult),
    delete: vi.fn().mockResolvedValue(deleteResult),
  };
  return chain;
};

const withChain = <T extends object>(repository: T, chain: ReturnType<typeof makeChain>) => {
  const query = vi.spyOn(repository as never, 'query').mockReturnValue(chain as never);
  return { repository, query };
};

describe('folder delete: SQL scoping', () => {
  beforeEach(() => {
    mockRaw.mockReset().mockResolvedValue({ rows: [] });
  });

  const expectScopedSubtree = (sql: string) => {
    expect(sql).toMatch(/WITH RECURSIVE subtree AS \( SELECT id FROM user_folders WHERE id = \$1 AND user_id = \$2 UNION SELECT/);
    expect(sql).not.toContain('UNION ALL');
    expect(sql).toMatch(/JOIN subtree s ON f\.folder_id = s\.id WHERE f\.user_id = \$2/);
    expect(sql).not.toMatch(/depth|LIMIT/i);
  };

  it('AC-5/AC-8: getSubtreeIds walks only down from the folder, inside the user\'s folders', async () => {
    mockRaw.mockResolvedValue({ rows: [{ id: '42' }, { id: 43 }] });

    await expect(new UserFoldersRepository().getSubtreeIds(USER_ID, FOLDER_ID)).resolves.toEqual([42, 43]);

    const { sql, params } = sqlOf();
    expect(params).toEqual([FOLDER_ID, USER_ID]);
    expectScopedSubtree(sql);
  });

  it('AC-5/AC-8: getSubtreeMediaIds reads the user\'s media in the subtree only, any status, ordered', async () => {
    mockRaw.mockResolvedValue({ rows: [{ id: '3' }, { id: '9' }] });

    await expect(new UserFoldersRepository().getSubtreeMediaIds(USER_ID, FOLDER_ID)).resolves.toEqual([3, 9]);

    const { sql, params } = sqlOf();
    expect(params).toEqual([FOLDER_ID, USER_ID]);
    expectScopedSubtree(sql);
    expect(sql).toMatch(/FROM media m WHERE m\.user_id = \$2 AND m\.folder_id IN \(SELECT id FROM subtree\) ORDER BY m\.id/);
    expect(sql).not.toMatch(/status|completed_at|blocked_at/);
  });

  it('AC-8: deleteIfEmpty is one statement scoped to the user, never the root, guarded on the subtree media', async () => {
    mockRaw.mockResolvedValue({ rows: [{ id: FOLDER_ID }] });

    await expect(new UserFoldersRepository().deleteIfEmpty(USER_ID, FOLDER_ID)).resolves.toBe(true);

    expect(mockRaw).toHaveBeenCalledTimes(1);
    const { sql, params } = sqlOf();
    expect(params).toEqual([FOLDER_ID, USER_ID]);
    expectScopedSubtree(sql);
    expect(sql).toMatch(/DELETE FROM user_folders WHERE id = \$1 AND user_id = \$2 AND is_root = false AND NOT EXISTS \(/);
    expect(sql).toMatch(/NOT EXISTS \( SELECT 1 FROM media m WHERE m\.folder_id IN \(SELECT id FROM subtree\) AND m\.requested_to_delete_at IS NULL \)/);
    expect(sql).toContain('RETURNING id');
  });

  it('AC-9: deleteIfEmpty reports false when nothing matched', async () => {
    await expect(new UserFoldersRepository().deleteIfEmpty(USER_ID, FOLDER_ID)).resolves.toBe(false);
  });

  it.each([true, false])('AC-8: deleteById matches only the user\'s non-root folder (result %s)', async (deleted) => {
    const chain = makeChain(undefined, deleted);
    const { repository } = withChain(new UserFoldersRepository(), chain);

    await expect(repository.deleteById(USER_ID, FOLDER_ID)).resolves.toBe(deleted);

    expect(chain.wheres).toEqual(
      expect.arrayContaining([
        ['id', '=', FOLDER_ID],
        ['user_id', '=', USER_ID],
        ['is_root', '=', false],
      ]),
    );
    expect(chain.delete).toHaveBeenCalledTimes(1);
  });

  const mediaRepository = () => new MediaRepository({ pagination: null } as unknown as RequestService);

  it('AC-5/AC-8: moveFromFolders is one update of folder_id, limited to those folders and that user', async () => {
    const chain = makeChain({ rowCount: 4 });
    const { repository } = withChain(mediaRepository(), chain);

    await expect(repository.moveFromFolders(USER_ID, [42, 43], 1)).resolves.toBe(4);

    expect(chain.whereIns).toEqual([['folder_id', [42, 43]]]);
    expect(chain.wheres).toEqual([
      ['user_id', '=', USER_ID],
      ['requested_to_delete_at', 'IS', null],
    ]);
    expect(chain.update).toHaveBeenCalledTimes(1);
    expect(chain.update).toHaveBeenCalledWith(['folder_id'], [1]);
  });

  it('AC-8: moveFromFolders with no folders queries nothing', async () => {
    const chain = makeChain();
    const { repository, query } = withChain(mediaRepository(), chain);

    await expect(repository.moveFromFolders(USER_ID, [], 1)).resolves.toBe(0);

    expect(query).not.toHaveBeenCalled();
    expect(chain.update).not.toHaveBeenCalled();
  });
});
