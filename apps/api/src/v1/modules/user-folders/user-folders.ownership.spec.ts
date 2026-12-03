import { BadRequestException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { IsUserAuthPipe } from 'src/pipes/is-user-auth.pipe';
import { UserFoldersController } from './user-folders.controller';
import { UserFoldersRepository } from './user-folders.repository';
import { UserFoldersService } from './user-folders.service';

/** The database client is the boundary: only the first-visit tests reach it. */
const mockDbQuery = jest.fn();
jest.mock('../../../../../../packages/database/dist/src/lib/client', () => ({
  ...jest.requireActual('../../../../../../packages/database/dist/src/lib/client'),
  getClient: () => ({
    config: { client: 'postgres', settings: {} },
    query: (...args: unknown[]) => mockDbQuery(...args),
  }),
}));

const PUBLIC_ID = '3f0c7a52-6d0e-4c0e-9a55-0d6f6d1b2a11';

const FOLDER = { id: 42, user_id: 7, children: [{ id: 50 }, { id: 51 }] };

const makeService = (contents: unknown = null) => {
  const repository = {
    getContents: jest.fn().mockResolvedValue(contents),
    getRoot: jest.fn().mockResolvedValue({ id: 1 }),
    getOwned: jest.fn().mockResolvedValue(null),
    create: jest.fn().mockResolvedValue({ id: 99, public_id: 'new' }),
    updateById: jest.fn().mockResolvedValue({ id: 42, name: 'New' }),
    getBreadcrumb: jest.fn().mockResolvedValue([{ public_id: 'root-uuid', name: 'root', is_root: true }]),
    createRoot: jest.fn().mockResolvedValue({ id: 1 }),
  };
  const mediaService = { findAll: jest.fn().mockResolvedValue([{ id: 900 }]) };
  const mediaRepository = {
    countByFolders: jest.fn().mockResolvedValue(new Map([[50, 3]])),
    moveToFolder: jest.fn().mockResolvedValue(2),
  };
  const logger = { info: jest.fn(), success: jest.fn() };
  const requestService = { log: jest.fn(() => logger) };
  const service = new UserFoldersService(
    repository as never,
    mediaService as never,
    mediaRepository as never,
    requestService as never,
  );
  return { service, repository, mediaService, mediaRepository };
};

describe('user folders: first visit', () => {
  type Row = { id: number; public_id: string; name: string; is_root: boolean; user_id: number; folder_id: number | null };
  let table: Row[] = [];
  let inserts: string[] = [];

  /** `user_folders` with its one-root-per-user unique index: the conflicting insert returns no row. */
  const fakeDb = async (sql: string, values: unknown[] = []) => {
    const text = sql.replace(/\s+/g, ' ').trim();
    if (/^INSERT INTO user_folders/i.test(text)) {
      inserts.push(text);
      const [name, userId] = values as [string, number];
      if (table.some((row) => row.user_id === userId && row.is_root)) {
        if (!/ON CONFLICT \(user_id\) WHERE is_root DO NOTHING/i.test(text)) throw new Error('duplicate key');
        return { rows: [], rowCount: 0 };
      }
      const row = { id: table.length + 1, public_id: 'root-uuid', name, is_root: true, user_id: userId, folder_id: null };
      table.push(row);
      return { rows: [row], rowCount: 1 };
    }
    const rootOnly = /is_root"? = \$\d+/i.test(text);
    const rows = table.filter((row) => values.includes(row.user_id) && (!rootOnly || row.is_root));
    return { rows, rowCount: rows.length };
  };

  const build = () => {
    const repository = new UserFoldersRepository();
    jest.spyOn(repository, 'getContents').mockImplementation(async () => {
      const root = table.find((row) => row.is_root);
      return (root ? { ...root, children: [] } : null) as never;
    });
    jest.spyOn(repository, 'getBreadcrumb').mockResolvedValue([] as never);
    const logger = { info: jest.fn(), success: jest.fn() };
    const log = jest.fn(() => logger);
    const service = new UserFoldersService(
      repository,
      { findAll: jest.fn().mockResolvedValue([]) } as never,
      { countByFolders: jest.fn().mockResolvedValue(new Map()) } as never,
      { log } as never,
    );
    return { controller: new UserFoldersController(service), logger, log };
  };

  beforeEach(() => {
    table = [];
    inserts = [];
    mockDbQuery.mockReset().mockImplementation(fakeDb);
  });

  it('AC-4: listing the folders of a user with none returns exactly one root, created on that read', async () => {
    const { controller, logger, log } = build();

    const folders = await controller.getAll(7);

    expect(folders).toHaveLength(1);
    expect(folders[0]).toMatchObject({ is_root: true, user_id: 7 });
    expect(table).toHaveLength(1);
    expect(log).toHaveBeenCalledWith('user-folders', { operation: 'user-folder-create-root' });
    expect(logger.success).toHaveBeenCalledWith('Root folder created', { user_id: 7, folder_id: folders[0].id });
  });

  it('AC-4: repeating the read leaves one root and inserts nothing more', async () => {
    const { controller, logger } = build();

    await controller.getAll(7);
    const again = await controller.getAll(7);

    expect(again).toHaveLength(1);
    expect(table).toHaveLength(1);
    expect(inserts).toHaveLength(1);
    expect(logger.success).toHaveBeenCalledTimes(1);
  });

  it('AC-4: running it alongside the root-folder read still leaves one root', async () => {
    const { controller } = build();

    const [folders, root] = await Promise.all([controller.getAll(7), controller.getRoot(7, {} as never)]);

    // Both reads found no root and both inserted: the unique index decides.
    expect(inserts).toHaveLength(2);
    expect(table).toHaveLength(1);
    expect(folders).toHaveLength(1);
    expect(folders[0].is_root).toBe(true);
    expect(root.id).toBe(folders[0].id);
  });
});

describe('user folders: ownership', () => {
  it('scopes the public_id lookup and the media read to the user in the path', async () => {
    const { service, repository, mediaService } = makeService(FOLDER);

    await new UserFoldersController(service).getOne(7, PUBLIC_ID, { paginated: true, page: 2, user_id: 999 } as never);

    expect(repository.getContents).toHaveBeenCalledWith(7, { public_id: PUBLIC_ID });
    expect(mediaService.findAll).toHaveBeenCalledWith(
      expect.objectContaining({ user_id: 7, folder_id: 42, paginated: true, page: 2 }),
    );
  });

  it('answers 404 and reads no media for a folder that is not the user\'s (or does not exist)', async () => {
    const { service, mediaService, mediaRepository } = makeService(null);
    const controller = new UserFoldersController(service);

    await expect(controller.getOne(7, PUBLIC_ID, {} as never)).rejects.toBeInstanceOf(NotFoundException);
    await expect(controller.getRoot(7, {} as never)).rejects.toBeInstanceOf(NotFoundException);
    expect(mediaService.findAll).not.toHaveBeenCalled();
    expect(mediaRepository.countByFolders).not.toHaveBeenCalled();
  });

  it('the root route reads the root of the user in the path, creating it on first use', async () => {
    const { service, repository } = makeService(FOLDER);
    repository.getRoot.mockResolvedValueOnce(null);

    await new UserFoldersController(service).getRoot(7, {} as never);

    expect(repository.createRoot).toHaveBeenCalledWith(7);
    expect(repository.getContents).toHaveBeenCalledWith(7, undefined);
  });

  describe('media and counts', () => {
    it('returns the folder with its media, and each subfolder with its media_count', async () => {
      const { service } = makeService(FOLDER);

      const result = await new UserFoldersController(service).getRoot(7, {} as never);

      expect(result.media).toEqual([{ id: 900 }]);
      expect(result.breadcrumb).toEqual([{ public_id: 'root-uuid', name: 'root', is_root: true }]);
      expect(result.children).toEqual([
        { id: 50, media_count: 3 },
        { id: 51, media_count: 0 },
      ]);
    });

    it('counts the subfolders under the same filters as the media list, for the same user', async () => {
      const { service, mediaRepository } = makeService(FOLDER);
      const filters = { search: 'sunset', media_type: 'IMAGE', completed: true, paginated: true, page: 3 };

      await new UserFoldersController(service).getRoot(7, filters as never);

      expect(mediaRepository.countByFolders).toHaveBeenCalledWith(7, [50, 51], filters);
    });
  });

  describe('creating a folder', () => {
    it('creates inside a parent the user owns, looked up by public_id inside their folders', async () => {
      const { service, repository } = makeService(FOLDER);
      repository.getOwned.mockResolvedValueOnce({ id: 42 });

      await new UserFoldersController(service).create(7, { name: 'Trips', parent_public_id: PUBLIC_ID });

      expect(repository.getOwned).toHaveBeenCalledWith(7, { public_id: PUBLIC_ID });
      expect(repository.create).toHaveBeenCalledWith({ name: 'Trips', user_id: 7, folder_id: 42 });
    });

    it('answers 404 and creates nothing when the parent is not theirs', async () => {
      const { service, repository } = makeService(FOLDER);

      await expect(
        new UserFoldersController(service).create(7, { name: 'Trips', parent_public_id: PUBLIC_ID }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(repository.create).not.toHaveBeenCalled();
    });

    it('creates in the root when no parent is given', async () => {
      const { service, repository } = makeService(FOLDER);

      await new UserFoldersController(service).create(7, { name: 'Trips' });

      expect(repository.create).toHaveBeenCalledWith({ name: 'Trips', user_id: 7, folder_id: 1 });
    });
  });

  describe('renaming a folder', () => {
    it('renames only a folder the user owns, looked up by public_id inside their folders', async () => {
      const { service, repository } = makeService(FOLDER);
      repository.getOwned.mockResolvedValueOnce({ id: 42, is_root: false });

      await new UserFoldersController(service).rename(7, PUBLIC_ID, { name: 'New' });

      expect(repository.getOwned).toHaveBeenCalledWith(7, { public_id: PUBLIC_ID });
      expect(repository.updateById).toHaveBeenCalledWith(42, 7, { name: 'New' });
    });

    it('answers 404 and writes nothing for a folder that is not theirs', async () => {
      const { service, repository } = makeService(FOLDER);

      await expect(new UserFoldersController(service).rename(7, PUBLIC_ID, { name: 'New' })).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(repository.updateById).not.toHaveBeenCalled();
    });

    it('refuses to rename the root', async () => {
      const { service, repository } = makeService(FOLDER);
      repository.getOwned.mockResolvedValueOnce({ id: 1, is_root: true });

      await expect(new UserFoldersController(service).rename(7, PUBLIC_ID, { name: 'New' })).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(repository.updateById).not.toHaveBeenCalled();
    });
  });

  describe('moving media to a folder', () => {
    it('moves into a folder the user owns, scoped to that user', async () => {
      const { service, repository, mediaRepository } = makeService(FOLDER);
      repository.getOwned.mockResolvedValueOnce({ id: 42, public_id: PUBLIC_ID });

      const result = await new UserFoldersController(service).moveMedia(7, PUBLIC_ID, { media_ids: [5, 6, 999] });

      expect(repository.getOwned).toHaveBeenCalledWith(7, { public_id: PUBLIC_ID });
      expect(mediaRepository.moveToFolder).toHaveBeenCalledWith(7, [5, 6, 999], 42);
      expect(result).toEqual({ moved: 2, folder_public_id: PUBLIC_ID });
    });

    it('answers 404 and moves nothing when the folder is not theirs', async () => {
      const { service, mediaRepository } = makeService(FOLDER);

      await expect(
        new UserFoldersController(service).moveMedia(7, PUBLIC_ID, { media_ids: [5] }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(mediaRepository.moveToFolder).not.toHaveBeenCalled();
    });
  });

  describe('IsUserAuthPipe on :id', () => {
    const pipeFor = (user: unknown) => new IsUserAuthPipe({ user } as never);

    it('lets a user address their own id', async () => {
      await expect(pipeFor({ id: 7, role: { name: 'USER' } }).transform('7')).resolves.toBe('7');
    });

    it('rejects another user and anonymous callers', async () => {
      await expect(pipeFor({ id: 8, role: { name: 'USER' } }).transform(7)).rejects.toBeInstanceOf(UnauthorizedException);
      await expect(pipeFor(undefined).transform(7)).rejects.toBeInstanceOf(UnauthorizedException);
    });
  });
});
