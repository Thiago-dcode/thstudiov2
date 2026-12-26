import type { Mock } from 'vitest';
import { DbException } from '@repo/database/exceptions';
import { UserFoldersRepository } from '../user-folders.repository';

const mockRaw = vi.fn();
vi.mock('@repo/database/facades', () => ({ Query: { raw: (...args: unknown[]) => mockRaw(...args) } }));

const ROW = { id: 5, public_id: 'p', name: 'n', description: null, color: null, is_root: false, user_id: 7, folder_id: 1 };

/** A query builder that records every `where` and answers `first`/`exists` from the test. */
const makeChain = (answers: { first?: unknown; exists?: boolean; count?: number }) => {
  const wheres: unknown[][] = [];
  const chain: Record<string, Mock> = {};
  for (const name of ['select', 'orderBy', 'update']) chain[name] = vi.fn().mockReturnValue(chain);
  chain.where = vi.fn((...args: unknown[]) => {
    wheres.push(args);
    return chain;
  });
  chain.first = vi.fn().mockResolvedValue(answers.first ?? null);
  chain.exists = vi.fn().mockResolvedValue(answers.exists ?? false);
  chain.count = vi.fn().mockResolvedValue(answers.count ?? 0);
  chain.get = vi.fn().mockResolvedValue([]);
  chain.insertAndGet = vi.fn().mockResolvedValue(ROW);
  return { chain, wheres };
};

const repositoryWith = (answers: Parameters<typeof makeChain>[0]) => {
  const repository = new UserFoldersRepository();
  const { chain, wheres } = makeChain(answers);
  vi.spyOn(repository as never, 'query').mockReturnValue(chain as never);
  return { repository, chain, wheres };
};

describe('UserFoldersRepository: ownership', () => {
  beforeEach(() => {
    mockRaw.mockReset().mockResolvedValue({ rows: [] });
  });

  it('looks a folder up by public_id only inside the caller\'s own folders', async () => {
    const { repository, wheres } = repositoryWith({ first: ROW });

    await repository.getContents(7, { public_id: 'abc' });

    expect(wheres).toContainEqual(['user_id', '=', 7]);
    expect(wheres).toContainEqual(['public_id', '=', 'abc']);
  });

  it('returns null for a folder that is not the caller\'s', async () => {
    const { repository } = repositoryWith({ first: null });
    await expect(repository.getContents(7, { public_id: 'someone-elses' })).resolves.toBeNull();
  });

  it('refuses a parent that is not the caller\'s folder (create)', async () => {
    const { repository, wheres, chain } = repositoryWith({ exists: false });

    await expect(repository.create({ user_id: 7, name: 'x', folder_id: 99 })).rejects.toMatchObject({ code: 400 });

    expect(wheres).toContainEqual(['user_id', '=', 7]);
    expect(chain.insertAndGet).not.toHaveBeenCalled();
  });

  it('refuses a foreign parent when moving a folder, without writing', async () => {
    const { repository, chain } = repositoryWith({ first: ROW, exists: false });

    await expect(repository.updateById(5, 7, { folder_id: 99 })).rejects.toBeInstanceOf(DbException);

    expect(chain.update).not.toHaveBeenCalled();
  });

  it('refuses to move the root folder', async () => {
    const { repository, chain } = repositoryWith({ first: { ...ROW, is_root: true, folder_id: null }, exists: true });

    await expect(repository.updateById(5, 7, { folder_id: 2 })).rejects.toMatchObject({ code: 400 });

    expect(chain.update).not.toHaveBeenCalled();
  });

  it('refuses to move a folder into one of its own subfolders', async () => {
    mockRaw.mockResolvedValue({ rows: [{ '?column?': 1 }] });
    const { repository, chain } = repositoryWith({ first: ROW, exists: true });

    await expect(repository.updateById(5, 7, { folder_id: 6 })).rejects.toMatchObject({ code: 400 });

    expect(chain.update).not.toHaveBeenCalled();
  });

  describe('subfolder limit', () => {
    it('refuses a 101st subfolder (create)', async () => {
      const { repository, chain } = repositoryWith({ exists: true, count: 100 });

      await expect(repository.create({ user_id: 7, name: 'x', folder_id: 1 })).rejects.toMatchObject({ code: 400 });

      expect(chain.insertAndGet).not.toHaveBeenCalled();
    });

    it('allows the 100th subfolder (create)', async () => {
      const { repository, chain } = repositoryWith({ exists: true, count: 99 });

      await repository.create({ user_id: 7, name: 'x', folder_id: 1 });

      expect(chain.insertAndGet).toHaveBeenCalled();
    });

    it('refuses to move a folder into a parent that is full, without writing', async () => {
      const { repository, chain } = repositoryWith({ first: ROW, exists: true, count: 100 });

      await expect(repository.updateById(5, 7, { folder_id: 9 })).rejects.toMatchObject({ code: 400 });

      expect(chain.update).not.toHaveBeenCalled();
    });

    it('does not count the folder being moved towards its new parent', async () => {
      const { repository, wheres } = repositoryWith({ first: ROW, exists: true, count: 0 });

      await repository.updateById(5, 7, { folder_id: 9 });

      expect(wheres).toContainEqual(['id', '!=', 5]);
    });
  });

  it('updates only the caller\'s folder, and null when it is not theirs', async () => {
    const owned = repositoryWith({ first: ROW });
    await owned.repository.updateById(5, 7, { name: 'new' });
    expect(owned.wheres).toContainEqual(['user_id', '=', 7]);
    expect(owned.chain.update).toHaveBeenCalledWith(['name'], ['new']);

    const foreign = repositoryWith({ first: null });
    await expect(foreign.repository.updateById(5, 7, { name: 'new' })).resolves.toBeNull();
    expect(foreign.chain.update).not.toHaveBeenCalled();
  });

  it('ignores columns outside the allowed list (is_root, user_id)', async () => {
    const { repository, chain } = repositoryWith({ first: ROW });

    await repository.updateById(5, 7, { name: 'ok', is_root: true, user_id: 1 } as never);

    expect(chain.update).toHaveBeenCalledWith(['name'], ['ok']);
  });
});

describe('UserFoldersRepository: parents', () => {
  beforeEach(() => {
    mockRaw.mockReset();
  });

  it('walks up from the folder inside the user\'s own folders, root first, with full folder rows and depth', async () => {
    mockRaw.mockResolvedValue({
      rows: [
        { id: 1, public_id: 'r', name: 'root', description: null, color: null, is_root: true, folder_id: null, depth: 0 },
        { id: 42, public_id: 'c', name: 'child', description: null, color: null, is_root: false, folder_id: 1, depth: 1 },
      ],
    });

    const parents = await new UserFoldersRepository().getParents(7, 42);

    const [sql, params] = mockRaw.mock.calls[0] as [string, unknown[]];
    expect(params).toEqual([42, 7]);
    expect(sql).toMatch(/WHERE id = \$1 AND user_id = \$2/);
    expect(sql).toMatch(/WHERE f\.user_id = \$2[\s\S]*AND p\.depth < 64/);
    expect(sql).toMatch(/ORDER BY depth DESC/);
    expect(parents).toEqual([
      { id: 1, public_id: 'r', name: 'root', description: null, color: null, is_root: true, folder_id: null, depth: 0, user_id: 7 },
      { id: 42, public_id: 'c', name: 'child', description: null, color: null, is_root: false, folder_id: 1, depth: 1, user_id: 7 },
    ]);
  });
});
