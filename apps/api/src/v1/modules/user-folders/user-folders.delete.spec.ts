import { BadRequestException, INestApplication, NotFoundException, UnauthorizedException, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { QueueHelper } from '@repo/backend-lib/utils';
import request from 'supertest';
import { requestStorage } from 'src/common/services/request-storage';
import { RequestService } from 'src/common/services/request.service';
import { consoleRequestService } from 'src/common/testing/console-logger';
import { ModelExistPipe } from 'src/pipes/model-exist.pipe';
import { UserFoldersController } from './user-folders.controller';
import { UserFoldersService } from './user-folders.service';

const USER_ID = 7;
const USER_PUBLIC_ID = 'user-public-uuid';
const OTHER_ID = 8;
const ADMIN_ID = 99;
const ROOT_ID = 1;
const TARGET_ID = 10;

const uuid = (n: number) => `3f0c7a52-6d0e-4c0e-9a55-${String(n).padStart(12, '0')}`;
const FOLDER_NAME = 'SECRETFOLDERNAME';

type Folder = { id: number; public_id: string; name: string; is_root: boolean; user_id: number; folder_id: number | null };
type Media = {
  id: number;
  user_id: number;
  folder_id: number | null;
  requested_to_delete_at?: Date | null;
  delete_tries?: number;
};

/** An in-memory folder tree standing in for the database behind the mocked repositories. */
const world = { folders: [] as Folder[], media: [] as Media[] };

const folder = (id: number, parent: number | null, over: Partial<Folder> = {}): Folder => ({
  id,
  public_id: uuid(id),
  name: `${FOLDER_NAME}-${id}`,
  is_root: false,
  user_id: USER_ID,
  folder_id: parent,
  ...over,
});

/**
 * root(1) -> target(10) -> child(11) -> grandchild(12); root -> sibling(20).
 * Another user: root(2) -> foreign(30).
 */
const seed = () => {
  world.folders = [
    folder(ROOT_ID, null, { is_root: true }),
    folder(TARGET_ID, ROOT_ID),
    folder(11, TARGET_ID),
    folder(12, 11),
    folder(20, ROOT_ID),
    folder(2, null, { is_root: true, user_id: OTHER_ID }),
    folder(30, 2, { user_id: OTHER_ID }),
  ];
  world.media = [
    { id: 100, user_id: USER_ID, folder_id: ROOT_ID, requested_to_delete_at: null, delete_tries: 0 },
    { id: 101, user_id: USER_ID, folder_id: TARGET_ID, requested_to_delete_at: null, delete_tries: 0 },
    { id: 102, user_id: USER_ID, folder_id: 11, requested_to_delete_at: null, delete_tries: 0 },
    { id: 103, user_id: USER_ID, folder_id: 12, requested_to_delete_at: null, delete_tries: 0 },
    { id: 104, user_id: USER_ID, folder_id: 20, requested_to_delete_at: null, delete_tries: 0 },
    { id: 105, user_id: USER_ID, folder_id: null, requested_to_delete_at: null, delete_tries: 0 },
    { id: 300, user_id: OTHER_ID, folder_id: 30, requested_to_delete_at: null, delete_tries: 0 },
  ];
};

const subtreeOf = (userId: number, folderId: number): number[] => {
  const self = world.folders.find((f) => f.id === folderId && f.user_id === userId);
  if (!self) return [];
  const children = world.folders.filter((f) => f.folder_id === folderId && f.user_id === userId);
  return [folderId, ...children.flatMap((child) => subtreeOf(userId, child.id))];
};
const mediaIn = (userId: number, folderId: number) => {
  const tree = subtreeOf(userId, folderId);
  return world.media.filter((m) => m.user_id === userId && tree.includes(m.folder_id as number)).map((m) => m.id).sort((a, b) => a - b);
};
const removeTree = (userId: number, folderId: number) => {
  const tree = subtreeOf(userId, folderId);
  world.folders = world.folders.filter((f) => !tree.includes(f.id));
  for (const m of world.media) if (tree.includes(m.folder_id as number)) m.folder_id = null;
};

const repository = {
  getOwned: jest.fn(),
  getRoot: jest.fn(),
  createRoot: jest.fn(),
  getSubtreeIds: jest.fn(),
  getSubtreeMediaIds: jest.fn(),
  markSnapshotMediaForDeletion: jest.fn(),
  deleteById: jest.fn(),
  deleteIfEmpty: jest.fn(),
};
const mediaRepository = { moveFromFolders: jest.fn() };
const mediaService = {
  deleteManyForOwner: jest.fn(),
  delete: jest.fn(),
  deleteMany: jest.fn(),
  announceDeletionMarks: jest.fn(),
};
/** Ids whose delete fails and whose row stays. */
const failing = new Set<number>();
let enqueue: jest.SpyInstance;

const wireWorld = () => {
  mediaService.announceDeletionMarks.mockResolvedValue(undefined);
  repository.getOwned.mockImplementation(async (userId: number, by: { id?: number; public_id?: string }) =>
    world.folders.find((f) => f.user_id === userId && (by.public_id ? f.public_id === by.public_id : f.id === by.id)) ?? null,
  );
  repository.getRoot.mockImplementation(async (userId: number) => world.folders.find((f) => f.user_id === userId && f.is_root) ?? null);
  repository.createRoot.mockImplementation(async (userId: number) => {
    const root = folder(900, null, { is_root: true, user_id: userId });
    world.folders.push(root);
    return root;
  });
  repository.getSubtreeIds.mockImplementation(async (userId: number, id: number) => subtreeOf(userId, id));
  repository.getSubtreeMediaIds.mockImplementation(async (userId: number, id: number) => mediaIn(userId, id));
  repository.markSnapshotMediaForDeletion.mockImplementation(
    async (userId: number, folderId: number, snapshot: number[]) => {
      const tree = subtreeOf(userId, folderId);
      return world.media
        .filter((m) => m.user_id === userId && snapshot.includes(m.id) && tree.includes(m.folder_id as number))
        .map((m) => {
          const newly_marked = !m.requested_to_delete_at;
          m.requested_to_delete_at ??= new Date('2026-12-03T00:00:00.000Z');
          m.delete_tries ??= 0;
          return {
            id: m.id,
            user_id: m.user_id,
            public_id: `media-${m.id}`,
            requested_to_delete_at: m.requested_to_delete_at,
            newly_marked,
          };
        });
    },
  );
  repository.deleteById.mockImplementation(async (userId: number, id: number) => {
    const found = world.folders.some((f) => f.id === id && f.user_id === userId && !f.is_root);
    if (found) removeTree(userId, id);
    return found;
  });
  repository.deleteIfEmpty.mockImplementation(async (userId: number, id: number) => {
    const found = world.folders.some((f) => f.id === id && f.user_id === userId && !f.is_root);
    const liveMediaRemain = world.media.some(
      (m) => m.user_id === userId && mediaIn(userId, id).includes(m.id) && !m.requested_to_delete_at,
    );
    if (!found || liveMediaRemain) return false;
    removeTree(userId, id);
    return true;
  });
  mediaRepository.moveFromFolders.mockImplementation(async (userId: number, ids: number[], targetId: number) => {
    const moving = world.media.filter(
      (m) => m.user_id === userId && !m.requested_to_delete_at && ids.includes(m.folder_id as number),
    );
    for (const m of moving) m.folder_id = targetId;
    return moving.length;
  });
  mediaService.deleteManyForOwner.mockImplementation(async (_owner: unknown, ids: number[]) => {
    const deleted: number[] = [];
    const errors: { media_id: number; message: string }[] = [];
    for (const id of ids) {
      if (failing.has(id)) errors.push({ media_id: id, message: 'boom SECRETPATH users/x/media/y' });
      else {
        const item = world.media.find((m) => m.id === id);
        if (item) {
          item.requested_to_delete_at ??= new Date('2026-12-03T00:00:00.000Z');
          item.delete_tries ??= 0;
        }
        deleted.push(id);
      }
    }
    return { deleted, errors };
  });
};

type Line = { level: string; text: string; entry: Record<string, unknown> };
let output: Line[] = [];

/** Looks a key up at any depth, so the assertions do not depend on the entry's exact nesting. */
const find = (value: unknown, key: string): unknown => {
  if (!value || typeof value !== 'object') return undefined;
  const record = value as Record<string, unknown>;
  if (key in record) return record[key];
  for (const child of Object.values(record)) {
    const hit = find(child, key);
    if (hit !== undefined) return hit;
  }
  return undefined;
};
const deleteLines = () => output.filter((line) => find(line.entry, 'operation') === 'user-folder-delete');
const named = (message: string) => deleteLines().filter((line) => line.text.includes(message));

const captureConsole = () => {
  output = [];
  for (const method of ['log', 'warn', 'error', 'debug'] as const) {
    jest.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      const text = args.map(String).join(' ');
      let entry: Record<string, unknown> = {};
      try {
        entry = JSON.parse(text);
      } catch {
        /* not a log line */
      }
      output.push({ level: String(entry.level ?? ''), text, entry });
    });
  }
};

const requestService = consoleRequestService();
const buildService = () =>
  new UserFoldersService(repository as never, mediaService as never, mediaRepository as never, requestService);
const buildController = () => new UserFoldersController(buildService());

const as = <T>(user: { id: number; public_id: string; role?: { name: string } } | null, fn: () => Promise<T>): Promise<T> =>
  requestStorage.run({ requestId: 'req-abc', user, method: null } as never, fn);
const OWNER = { id: USER_ID, public_id: USER_PUBLIC_ID, role: { name: 'USER' } };

const remove = (publicId: string, deleteItems: boolean, userId = USER_ID) =>
  as(OWNER, async () => buildController().remove(userId, publicId, { delete_items: deleteItems }));

beforeEach(() => {
  jest.restoreAllMocks();
  jest.resetAllMocks();
  seed();
  failing.clear();
  wireWorld();
  captureConsole();
  enqueue = jest.spyOn(QueueHelper, 'createDeleteUserFolderJob').mockResolvedValue(undefined);
});

afterAll(() => jest.restoreAllMocks());

const expectNothingDone = () => {
  expect(repository.getSubtreeIds).not.toHaveBeenCalled();
  expect(repository.getSubtreeMediaIds).not.toHaveBeenCalled();
  expect(repository.markSnapshotMediaForDeletion).not.toHaveBeenCalled();
  expect(repository.createRoot).not.toHaveBeenCalled();
  expect(repository.deleteById).not.toHaveBeenCalled();
  expect(repository.deleteIfEmpty).not.toHaveBeenCalled();
  expect(mediaRepository.moveFromFolders).not.toHaveBeenCalled();
  expect(mediaService.deleteManyForOwner).not.toHaveBeenCalled();
  expect(enqueue).not.toHaveBeenCalled();
};

describe('DELETE /users/:id/folders/:public_id over HTTP', () => {
  let app: INestApplication;
  const remover = jest.fn();
  let caller: unknown = OWNER;

  /** The real controller, `IsUserAuthPipe` and the app's ValidationPipe and query parser options. */
  const boot = async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [UserFoldersController],
      providers: [
        { provide: UserFoldersService, useValue: { remove: remover } },
        { provide: RequestService, useValue: { get user() { return caller; } } },
      ],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    (app.getHttpAdapter().getInstance() as { set: (k: string, v: string) => void }).set('query parser', 'extended');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: false, transform: true }));
    await app.init();
  };

  beforeAll(boot);
  afterAll(async () => {
    await app?.close();
  });
  beforeEach(() => {
    caller = OWNER;
    remover.mockReset().mockResolvedValue({ status: 'deleted' });
    // The database boundary behind the `:id` existence check.
    jest.spyOn(ModelExistPipe.prototype, 'transform').mockImplementation(async (value: unknown) => value);
  });

  const del = (query: string, publicId = uuid(TARGET_ID)) =>
    request(app.getHttpServer()).delete(`/users/${USER_ID}/folders/${publicId}${query}`);

  it.each([
    '',
    '?delete_items=yes',
    '?delete_items=',
    '?delete_items',
    '?delete_items=TRUE',
    '?delete_items=true&delete_items=false',
    '?delete_items[]=1',
  ])(
    'AC-1: query %j is a 400 and the service is never called',
    async (query) => {
      await del(query).expect(400);
      expect(remover).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['false', false],
    ['0', false],
    ['true', true],
    ['1', true],
  ])('AC-1: delete_items=%s reaches the service as the boolean %s', async (raw, expected) => {
    await del(`?delete_items=${raw}`).expect(200);
    expect(remover).toHaveBeenCalledWith(USER_ID, uuid(TARGET_ID), expected);
    expect(remover.mock.calls[0][2]).toBe(expected);
  });

  it.each(['42', 'not-a-uuid', '3f0c7a52-6d0e-1c0e-9a55-0d6f6d1b2a11'])('AC-2: public_id %j is a 400', async (publicId) => {
    await del('?delete_items=true', publicId).expect(400);
    expect(remover).not.toHaveBeenCalled();
  });

  it('AC-3: another signed-in user is stopped with 401 before the service', async () => {
    caller = { id: OTHER_ID, role: { name: 'USER' } };
    await del('?delete_items=true').expect(401);
    expect(remover).not.toHaveBeenCalled();
  });
});

describe('deleting a folder: who and what', () => {
  describe.each([true, false])('delete_items=%s', (deleteItems) => {
    it('AC-2: a missing folder is 404 "Folder not found", nothing written or enqueued', async () => {
      const attempt = remove(uuid(555), deleteItems);

      await expect(attempt).rejects.toBeInstanceOf(NotFoundException);
      await expect(attempt).rejects.toThrow('Folder not found');
      expectNothingDone();
    });

    it('AC-2: another user\'s folder is the same 404, and the lookup is scoped to the caller', async () => {
      const attempt = remove(uuid(30), deleteItems);

      await expect(attempt).rejects.toThrow('Folder not found');
      await expect(attempt).rejects.toBeInstanceOf(NotFoundException);
      expect(repository.getOwned).toHaveBeenCalledWith(USER_ID, { public_id: uuid(30) });
      expect(world.folders.some((f) => f.id === 30)).toBe(true);
      expectNothingDone();
    });

    it.each([
      ['an admin', { id: ADMIN_ID, public_id: 'admin', role: { name: 'ADMIN' } }],
      ['another user', { id: OTHER_ID, public_id: 'other', role: { name: 'USER' } }],
      ['no user', null],
    ])('AC-3: %s calling for someone else\'s id gets 401 and nothing is read or written', async (_label, user) => {
      await expect(
        as(user, async () => buildController().remove(USER_ID, uuid(TARGET_ID), { delete_items: deleteItems })),
      ).rejects.toBeInstanceOf(UnauthorizedException);

      expect(repository.getOwned).not.toHaveBeenCalled();
      expectNothingDone();
    });

    it('AC-4: the root folder is a 400 and nothing changes', async () => {
      const before = JSON.stringify(world);
      const attempt = remove(uuid(ROOT_ID), deleteItems);

      await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
      await expect(attempt).rejects.toThrow('The root folder cannot be deleted');
      expect(JSON.stringify(world)).toBe(before);
      expectNothingDone();
    });
  });
});

describe('delete_items=false', () => {
  it('AC-5/AC-8: moves the whole subtree to the root, then removes the folders; nothing else changes', async () => {
    const result = await remove(uuid(TARGET_ID), false);

    expect(result).toEqual({
      folder_public_id: uuid(TARGET_ID),
      status: 'deleted',
      media_count: 3,
      deleted: [],
      moved: 3,
      errors: [],
    });
    expect(Object.fromEntries(world.media.map((m) => [m.id, m.folder_id]))).toEqual({
      100: ROOT_ID,
      101: ROOT_ID,
      102: ROOT_ID,
      103: ROOT_ID,
      104: 20,
      105: null,
      300: 30,
    });
    expect(world.folders.map((f) => f.id).sort((a, b) => a - b)).toEqual([1, 2, 20, 30]);
    expect(mediaRepository.moveFromFolders).toHaveBeenCalledWith(USER_ID, [10, 11, 12], ROOT_ID);
    expect(mediaRepository.moveFromFolders.mock.invocationCallOrder[0]).toBeLessThan(
      repository.deleteById.mock.invocationCallOrder[0],
    );
    expect(repository.deleteById).toHaveBeenCalledWith(USER_ID, TARGET_ID);
    expect(mediaService.deleteManyForOwner).not.toHaveBeenCalled();
    expect(mediaService.delete).not.toHaveBeenCalled();
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('AC-5: a folder with more than 50 media is still moved synchronously', async () => {
    for (let id = 1000; id < 1080; id++) world.media.push({ id, user_id: USER_ID, folder_id: 11 });

    const result = await remove(uuid(TARGET_ID), false);

    expect(result).toMatchObject({ status: 'deleted', moved: 83, media_count: 83 });
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('AC-5: creates the root on first use and moves into it', async () => {
    world.folders = world.folders.filter((f) => f.id !== ROOT_ID);

    await remove(uuid(TARGET_ID), false);

    expect(repository.createRoot).toHaveBeenCalledWith(USER_ID);
    expect(world.media.find((m) => m.id === 103)?.folder_id).toBe(900);
  });

  it('AC-5: a failed move leaves the folder in place', async () => {
    mediaRepository.moveFromFolders.mockRejectedValue(new Error('db down'));

    await expect(remove(uuid(TARGET_ID), false)).rejects.toThrow('db down');

    expect(repository.deleteById).not.toHaveBeenCalled();
  });

  it('AC-4: live media moves to root while an existing tombstone remains tombstoned and in place', async () => {
    const tombstone = world.media.find((m) => m.id === 102)!;
    tombstone.requested_to_delete_at = new Date('2026-12-02T00:00:00.000Z');
    tombstone.delete_tries = 2;

    const result = await remove(uuid(TARGET_ID), false);

    expect(result).toMatchObject({ status: 'deleted', moved: 2, media_count: 2, deleted: [] });
    expect(world.media.find((m) => m.id === 101)?.folder_id).toBe(ROOT_ID);
    expect(world.media.find((m) => m.id === 103)?.folder_id).toBe(ROOT_ID);
    // Folder removal may null the FK; it must not put this row into the visible root or clear its tombstone.
    expect(tombstone).toMatchObject({ folder_id: null, delete_tries: 2 });
    expect(tombstone.requested_to_delete_at).toEqual(new Date('2026-12-02T00:00:00.000Z'));
    expect(mediaRepository.moveFromFolders).toHaveBeenCalledWith(USER_ID, [10, 11, 12], ROOT_ID);
  });

  it('AC-5: a folder already removed by a concurrent request still reports deleted', async () => {
    repository.deleteById.mockResolvedValue(false);

    await expect(remove(uuid(TARGET_ID), false)).resolves.toMatchObject({ status: 'deleted' });
  });
});

describe('delete_items=true, inline', () => {
  it('AC-7: a subtree with no media is removed synchronously with no job', async () => {
    world.media = world.media.filter((m) => ![101, 102, 103].includes(m.id));

    const result = await remove(uuid(TARGET_ID), true);

    expect(result).toEqual({
      folder_public_id: uuid(TARGET_ID),
      status: 'deleted',
      media_count: 0,
      deleted: [],
      moved: 0,
      errors: [],
    });
    expect(world.folders.map((f) => f.id).sort((a, b) => a - b)).toEqual([1, 2, 20, 30]);
    expect(mediaService.deleteManyForOwner).not.toHaveBeenCalled();
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('AC-3/AC-6: only subtree media are marked; their rows remain and nothing is moved', async () => {
    const result = await remove(uuid(TARGET_ID), true);

    expect(result).toMatchObject({ status: 'deleted', deleted: [101, 102, 103], media_count: 3, moved: 0, errors: [] });
    expect(world.media.map((m) => [m.id, m.folder_id])).toEqual([
      [100, ROOT_ID],
      [101, null],
      [102, null],
      [103, null],
      [104, 20],
      [105, null],
      [300, 30],
    ]);
    expect(world.media.filter((m) => [101, 102, 103].includes(m.id)).every((m) => !!m.requested_to_delete_at)).toBe(true);
    expect(world.media.filter((m) => [101, 102, 103].includes(m.id)).every((m) => m.delete_tries === 0)).toBe(true);
    expect(repository.markSnapshotMediaForDeletion).toHaveBeenCalledWith(USER_ID, TARGET_ID, [101, 102, 103]);
    expect(mediaService.deleteManyForOwner).not.toHaveBeenCalled();
    expect(mediaRepository.moveFromFolders).not.toHaveBeenCalled();
    expect(repository.deleteById).not.toHaveBeenCalled();
  });

  it('AC-3/AC-5: a snapshot item that cannot be marked keeps the live tree; retry marks it and finalizes', async () => {
    repository.markSnapshotMediaForDeletion.mockImplementationOnce(async (userId: number, folderId: number, snapshot: number[]) => {
      const ids = snapshot.filter((id) => id !== 102);
      const tree = subtreeOf(userId, folderId);
      return world.media
        .filter((m) => ids.includes(m.id) && m.user_id === userId && tree.includes(m.folder_id as number))
        .map((m) => {
          const newly_marked = !m.requested_to_delete_at;
          m.requested_to_delete_at ??= new Date('2026-12-03T00:00:00.000Z');
          m.delete_tries ??= 0;
          return { id: m.id, user_id: m.user_id, public_id: `media-${m.id}`, requested_to_delete_at: m.requested_to_delete_at, newly_marked };
        });
    });

    const first = await remove(uuid(TARGET_ID), true);

    expect(first).toMatchObject({ status: 'incomplete', deleted: [101, 103], media_count: 3, moved: 0, errors: [] });
    expect(subtreeOf(USER_ID, TARGET_ID)).toEqual([10, 11, 12]);
    expect(world.media.find((m) => m.id === 102)?.folder_id).toBe(11);
    expect(world.media.find((m) => m.id === 102)?.requested_to_delete_at).toBeNull();

    const second = await remove(uuid(TARGET_ID), true);

    expect(second).toMatchObject({ status: 'deleted', deleted: [101, 102, 103], errors: [], media_count: 3 });
    expect(world.media.find((m) => m.id === 102)?.requested_to_delete_at).toBeInstanceOf(Date);
    expect(world.folders.some((f) => [10, 11, 12].includes(f.id))).toBe(false);
  });

  it('AC-10: media added after the snapshot is neither deleted nor moved, and the folder is kept', async () => {
    repository.getSubtreeMediaIds.mockImplementationOnce(async (userId: number, id: number) => {
      const snapshot = mediaIn(userId, id);
      world.media.push({ id: 200, user_id: USER_ID, folder_id: 12 });
      return snapshot;
    });

    const result = await remove(uuid(TARGET_ID), true);

    expect(result).toMatchObject({ status: 'incomplete', deleted: [101, 102, 103], errors: [], media_count: 3 });
    expect(world.media.find((m) => m.id === 200)?.folder_id).toBe(12);
    expect(subtreeOf(USER_ID, TARGET_ID)).toEqual([10, 11, 12]);
    expect(mediaRepository.moveFromFolders).not.toHaveBeenCalled();
    expect(repository.deleteById).not.toHaveBeenCalled();
  });

  it('AC-3: rows remain after marking even when the folder tree is finalized', async () => {
    const result = await remove(uuid(TARGET_ID), true);

    expect(result.status).toBe('deleted');
    expect(world.media.filter((m) => [101, 102, 103].includes(m.id))).toHaveLength(3);
    expect(world.media.filter((m) => [101, 102, 103].includes(m.id)).every((m) => !!m.requested_to_delete_at)).toBe(true);
    expect(mediaService.deleteManyForOwner).not.toHaveBeenCalled();
  });
});

describe('delete_items=true, queued (more than 50 media)', () => {
  const fill = (total: number) => {
    // 3 are already in the subtree.
    for (let id = 1000; id < 1000 + total - 3; id++) world.media.push({ id, user_id: USER_ID, folder_id: 12 });
  };

  it('AC-6: exactly 50 media are deleted inline', async () => {
    fill(50);

    const result = await remove(uuid(TARGET_ID), true);

    expect(result.status).toBe('deleted');
    expect(result.deleted).toHaveLength(50);
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('AC-11: 51 media enqueue one job with the snapshot and the trace carrier, deleting nothing', async () => {
    fill(51);
    const snapshot = mediaIn(USER_ID, TARGET_ID);
    let carriedId: unknown;
    enqueue.mockImplementation(async (_dto: unknown, carrier: { id: () => string }) => {
      carriedId = carrier.id();
    });

    const result = await remove(uuid(TARGET_ID), true);

    expect(result).toEqual({
      folder_public_id: uuid(TARGET_ID),
      status: 'queued',
      media_count: 51,
      deleted: [],
      moved: 0,
      errors: [],
    });
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(enqueue.mock.calls[0][0]).toEqual({
      user_id: USER_ID,
      user_public_id: USER_PUBLIC_ID,
      folder_id: TARGET_ID,
      media_ids: snapshot,
    });
    expect(enqueue.mock.calls[0][1]).toMatchObject({ service: 'api' });
    expect(carriedId).toBe('req-abc');
    expect(world.media.filter((m) => snapshot.includes(m.id)).every((m) => !!m.requested_to_delete_at)).toBe(true);
    expect(mediaService.deleteManyForOwner).not.toHaveBeenCalled();
    expect(repository.deleteIfEmpty).not.toHaveBeenCalled();
    expect(repository.deleteById).not.toHaveBeenCalled();
    expect(mediaRepository.moveFromFolders).not.toHaveBeenCalled();
  });

  it('AC-11: an enqueue failure errors the request and changes nothing', async () => {
    fill(60);
    enqueue.mockRejectedValue(new Error('redis down'));

    await expect(remove(uuid(TARGET_ID), true)).rejects.toThrow('redis down');

    expect(world.media.filter((m) => m.user_id === USER_ID && [10, 11, 12].includes(m.folder_id as number)).every((m) => !!m.requested_to_delete_at)).toBe(true);
    expect(mediaService.deleteManyForOwner).not.toHaveBeenCalled();
    expect(repository.deleteIfEmpty).not.toHaveBeenCalled();
  });
});

describe('deleteWithMedia re-runs', () => {
  const job = { user_id: USER_ID, user_public_id: USER_PUBLIC_ID, folder_id: TARGET_ID, media_ids: [101, 102, 103] };

  it('AC-13: after a partial run only snapshot media still in the subtree are deleted', async () => {
    world.media = world.media.filter((m) => m.id !== 101);
    world.media.find((m) => m.id === 102)!.folder_id = 20; // moved out meanwhile

    const result = await buildService().deleteWithMedia(job);

    expect(repository.markSnapshotMediaForDeletion).toHaveBeenCalledWith(USER_ID, TARGET_ID, [101, 102, 103]);
    expect(mediaService.deleteManyForOwner).not.toHaveBeenCalled();
    expect(result).toEqual({ status: 'deleted', deleted: [103], errors: [] });
    expect(world.media.find((m) => m.id === 102)?.folder_id).toBe(20);
    expect(world.media.find((m) => m.id === 103)?.requested_to_delete_at).toBeInstanceOf(Date);
  });

  it('AC-13: after a complete run it succeeds as a no-op', async () => {
    await buildService().deleteWithMedia(job);
    mediaService.deleteManyForOwner.mockClear();

    await expect(buildService().deleteWithMedia(job)).resolves.toEqual({ status: 'deleted', deleted: [], errors: [] });
    expect(mediaService.deleteManyForOwner).not.toHaveBeenCalled();
  });

  it('AC-13: after the folder was deleted with delete_items=false, the moved media are not deleted', async () => {
    await remove(uuid(TARGET_ID), false);

    await expect(buildService().deleteWithMedia(job)).resolves.toEqual({ status: 'deleted', deleted: [], errors: [] });

    expect(mediaService.deleteManyForOwner).not.toHaveBeenCalled();
    expect(world.media.filter((m) => [101, 102, 103].includes(m.id)).map((m) => m.folder_id)).toEqual([1, 1, 1]);
  });
});

describe('logging', () => {
  const expectClean = () => {
    for (const line of deleteLines()) {
      expect(line.text).not.toContain(FOLDER_NAME);
      expect(line.text).not.toContain('SECRETPATH');
      expect(line.text).not.toContain(USER_PUBLIC_ID);
      expect(line.text).not.toContain('media_ids');
      expect(find(line.entry, 'channel')).toBe('user-folders');
    }
  };

  it('AC-3: a failed atomic mark writes exactly one bounded error line with step and ids', async () => {
    repository.markSnapshotMediaForDeletion.mockRejectedValueOnce(new Error('SECRETPATH'));

    await expect(remove(uuid(TARGET_ID), true)).rejects.toThrow('SECRETPATH');

    const errors = deleteLines().filter((line) => line.level === 'ERROR');
    expect(errors).toHaveLength(1);
    expect(errors[0].text).toContain('Folder delete failed');
    expect(find(errors[0].entry, 'step')).toBe('mark');
    expect(find(errors[0].entry, 'user_id')).toBe(USER_ID);
    expect(find(errors[0].entry, 'folder_id')).toBe(TARGET_ID);
    expect(find(errors[0].entry, 'error_name')).toBe('Error');
    expect(deleteLines().some((line) => line.level === 'SUCCESS' || line.level === 'CRITICAL')).toBe(false);
    expectClean();
  });

  it.each([true, false])('AC-16: a successful delete (delete_items=%s) writes one success line', async (deleteItems) => {
    await remove(uuid(TARGET_ID), deleteItems);

    const success = deleteLines().filter((line) => line.level === 'SUCCESS');
    expect(success).toHaveLength(1);
    expect(success[0].text).toContain('Folder deleted');
    expect(find(success[0].entry, 'user_id')).toBe(USER_ID);
    expect(find(success[0].entry, 'folder_id')).toBe(TARGET_ID);
    expect(find(success[0].entry, 'delete_items')).toBe(deleteItems);
    expect(find(success[0].entry, deleteItems ? 'deleted_count' : 'moved')).toBe(3);
    expect(named('Folder delete started')).toHaveLength(1);
    expect(deleteLines().some((line) => ['ERROR', 'WARN', 'CRITICAL'].includes(line.level))).toBe(false);
    expectClean();
  });

  it('AC-16: kept only because media arrived is a warn with step delete-folder', async () => {
    repository.deleteIfEmpty.mockResolvedValue(false);

    await remove(uuid(TARGET_ID), true);

    const [line, ...rest] = named('Folder delete incomplete');
    expect(rest).toHaveLength(0);
    expect(line.level).toBe('WARN');
    expect(find(line.entry, 'step')).toBe('delete-folder');
    expect(deleteLines().some((entry) => entry.level === 'ERROR')).toBe(false);
  });

  it.each([
    ['snapshot', true, () => repository.getSubtreeMediaIds.mockRejectedValue(new Error('SECRETPATH'))],
    ['mark', true, () => repository.markSnapshotMediaForDeletion.mockRejectedValue(new Error('SECRETPATH'))],
    ['delete-folder', true, () => repository.deleteIfEmpty.mockRejectedValue(new Error('SECRETPATH'))],
    ['ensure-root', false, () => repository.getRoot.mockRejectedValue(new Error('SECRETPATH'))],
    ['move-media', false, () => mediaRepository.moveFromFolders.mockRejectedValue(new Error('SECRETPATH'))],
    ['delete-folder', false, () => repository.deleteById.mockRejectedValue(new Error('SECRETPATH'))],
  ])('AC-16: an unexpected throw at %s (delete_items=%s) writes one error line and rethrows', async (step, deleteItems, breakIt) => {
    breakIt();

    await expect(remove(uuid(TARGET_ID), deleteItems)).rejects.toThrow('SECRETPATH');

    const errors = deleteLines().filter((line) => line.level === 'ERROR');
    expect(errors).toHaveLength(1);
    expect(errors[0].text).toContain('Folder delete failed');
    expect(find(errors[0].entry, 'step')).toBe(step);
    expect(find(errors[0].entry, 'user_id')).toBe(USER_ID);
    expect(find(errors[0].entry, 'folder_id')).toBe(TARGET_ID);
    expect(find(errors[0].entry, 'error_name')).toBe('Error');
    expectClean();
  });

  it('AC-16: an enqueue failure writes one error line with step enqueue', async () => {
    for (let id = 1000; id < 1060; id++) world.media.push({ id, user_id: USER_ID, folder_id: 12 });
    enqueue.mockRejectedValue(new Error('redis down'));

    await expect(remove(uuid(TARGET_ID), true)).rejects.toThrow();

    const errors = deleteLines().filter((line) => line.level === 'ERROR');
    expect(errors).toHaveLength(1);
    expect(find(errors[0].entry, 'step')).toBe('enqueue');
    expectClean();
  });

  it('AC-16: the 401, 404 and 400 refusals write no delete line', async () => {
    await expect(remove(uuid(555), true)).rejects.toThrow();
    await expect(remove(uuid(ROOT_ID), true)).rejects.toThrow();
    await expect(as(null, async () => buildService().remove(USER_ID, uuid(TARGET_ID), true))).rejects.toThrow();

    expect(deleteLines()).toHaveLength(0);
  });
});
