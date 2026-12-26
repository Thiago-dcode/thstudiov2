import type { MockInstance } from 'vitest';
import { BadRequestException, INestApplication, NotFoundException, UnauthorizedException, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JobDispatcher } from '@repo/messaging/job-dispatcher';
import request from 'supertest';
import { requestStorage } from 'src/common/services/request-storage';
import { RequestService } from 'src/common/services/request.service';
import { consoleRequestService } from 'src/common/testing/console-logger';
import { ModelExistPipe } from 'src/pipes/model-exist.pipe';
import { BatchMediaUpdatesService } from '../../batch-media-updates/batch-media-updates.service';
import { UserFoldersController } from '../user-folders.controller';
import { UserFoldersService } from '../user-folders.service';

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

type Batch = {
  id: number;
  user_id: number;
  folder_id: number | null;
  folder_name: string;
  action: 'EDIT' | 'DELETE';
  include_children: boolean;
  status: 'loading' | 'success' | 'error';
  count: number;
  error_message: string | null;
  processed_at: Date | null;
};

/** An in-memory folder tree (and the batch table) standing in for the database behind the mocked repositories. */
const world = { folders: [] as Folder[], media: [] as Media[], batches: [] as Batch[] };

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
  world.batches = [];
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
  // batch_media_updates.folder_id: ON DELETE SET NULL.
  for (const b of world.batches) if (tree.includes(b.folder_id as number)) b.folder_id = null;
};
const batchOf = (id: number) => world.batches.find((b) => b.id === id);

const repository = {
  getOwned: vi.fn(),
  getRoot: vi.fn(),
  createRoot: vi.fn(),
  getSubtreeIds: vi.fn(),
  getSubtreeMediaIds: vi.fn(),
  markSnapshotMediaForDeletion: vi.fn(),
  deleteById: vi.fn(),
  deleteIfEmpty: vi.fn(),
};
const mediaRepository = { moveFromFolders: vi.fn() };
const batchRepository = { create: vi.fn(), findById: vi.fn(), setEndState: vi.fn(), findManyForPayload: vi.fn() };
let notify: MockInstance;
const mediaService = {
  deleteManyForOwner: vi.fn(),
  delete: vi.fn(),
  deleteMany: vi.fn(),
  announceDeletionMarks: vi.fn(),
  invalidateDuplicateCache: vi.fn(),
};
/** Ids whose delete fails and whose row stays. */
const failing = new Set<number>();
let enqueue: MockInstance<typeof JobDispatcher.createDeleteUserFolderJob>;

const wireWorld = () => {
  mediaService.announceDeletionMarks.mockResolvedValue(undefined);
  batchRepository.create.mockImplementation(async (data: Omit<Batch, 'id' | 'error_message' | 'processed_at'>) => {
    const row: Batch = { id: 500 + world.batches.length, error_message: null, processed_at: null, ...data };
    world.batches.push(row);
    return { ...row };
  });
  batchRepository.findById.mockImplementation(async (id: number) => {
    const row = batchOf(id);
    return row ? { ...row } : null;
  });
  batchRepository.setEndState.mockImplementation(async (id: number, data: Partial<Batch>) => {
    Object.assign(batchOf(id)!, data);
  });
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
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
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
  new UserFoldersService(
    repository as never,
    mediaService as never,
    mediaRepository as never,
    requestService,
    new BatchMediaUpdatesService(batchRepository as never),
  );
const buildController = () => new UserFoldersController(buildService());

const as = <T>(user: { id: number; public_id: string; role?: { name: string } } | null, fn: () => Promise<T>): Promise<T> =>
  requestStorage.run({ requestId: 'req-abc', user, method: null } as never, fn);
const OWNER = { id: USER_ID, public_id: USER_PUBLIC_ID, role: { name: 'USER' } };

const remove = (publicId: string, deleteItems: boolean, userId = USER_ID) =>
  as(OWNER, async () => buildController().remove(userId, publicId, { delete_items: deleteItems }));

beforeEach(() => {
  vi.restoreAllMocks();
  vi.resetAllMocks();
  seed();
  failing.clear();
  wireWorld();
  captureConsole();
  enqueue = vi.spyOn(JobDispatcher, 'createDeleteUserFolderJob').mockResolvedValue(undefined);
  notify = vi.spyOn(JobDispatcher, 'createOrUpdateUserNotificationJob').mockResolvedValue(undefined as never);
});

/** Runs the delete job for the last enqueued payload, with no request in the store (as the worker does). */
const runQueuedJob = () => buildService().removeFolderInJob(enqueue.mock.calls.at(-1)![0]);
/** The request, then the job it queued. */
const removeAndRun = async (publicId = uuid(TARGET_ID)) => {
  const response = await remove(publicId, true);
  const job = await runQueuedJob();
  return { response, job, batch: batchOf(enqueue.mock.calls.at(-1)![0].batch_id)! };
};
const QUEUED = (publicId = uuid(TARGET_ID)) => ({
  folder_public_id: publicId,
  status: 'queued',
  media_count: 0,
  deleted: [],
  moved: 0,
  errors: [],
});

afterAll(() => vi.restoreAllMocks());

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
  expect(batchRepository.create).not.toHaveBeenCalled();
};

describe('DELETE /users/:id/folders/:public_id over HTTP', () => {
  let app: INestApplication;
  const remover = vi.fn();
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
    vi.spyOn(ModelExistPipe.prototype, 'transform').mockImplementation(async (value: unknown) => value);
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

describe('delete_items=true: the request only records and queues', () => {
  it.each([
    ['an empty folder', () => { world.media = world.media.filter((m) => ![101, 102, 103].includes(m.id)); }],
    ['3 media', () => undefined],
    ['more than 50 media (no in-request small-tree path any more)', () => {
      for (let id = 1000; id < 1060; id++) world.media.push({ id, user_id: USER_ID, folder_id: 12 });
    }],
  ])('round 3: %s inserts one DELETE batch, enqueues the job with its id and deletes nothing in the request', async (_label, arrange) => {
    arrange();
    const before = JSON.stringify({ folders: world.folders, media: world.media });
    let carriedId: unknown;
    enqueue.mockImplementation(async (_dto, carrier) => {
      carriedId = typeof carrier?.id === 'function' ? carrier.id() : carrier?.id;
    });

    const result = await remove(uuid(TARGET_ID), true);

    expect(result).toEqual(QUEUED());
    expect(world.batches).toEqual([{
      id: 500,
      user_id: USER_ID,
      folder_id: TARGET_ID,
      folder_name: `${FOLDER_NAME}-${TARGET_ID}`,
      action: 'DELETE',
      include_children: true,
      status: 'loading',
      count: 0,
      error_message: null,
      processed_at: null,
    }]);
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(enqueue.mock.calls[0][0]).toEqual({ batch_id: 500, user_public_id: USER_PUBLIC_ID });
    expect(carriedId).toBe('req-abc');
    // No snapshot, no mark, no folder delete, no notification in the request.
    expect(JSON.stringify({ folders: world.folders, media: world.media })).toBe(before);
    expect(repository.getSubtreeMediaIds).not.toHaveBeenCalled();
    expect(repository.markSnapshotMediaForDeletion).not.toHaveBeenCalled();
    expect(repository.deleteIfEmpty).not.toHaveBeenCalled();
    expect(mediaService.announceDeletionMarks).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it('round 3 / ENQUEUE_FAILED: an enqueue failure rethrows and ends the batch as error ENQUEUE_FAILED, changing nothing else', async () => {
    enqueue.mockRejectedValue(new Error('redis down'));
    const before = JSON.stringify({ folders: world.folders, media: world.media });

    await expect(remove(uuid(TARGET_ID), true)).rejects.toThrow('redis down');

    expect(world.batches[0]).toMatchObject({ status: 'error', count: 0, error_message: 'ENQUEUE_FAILED' });
    expect(world.batches[0].processed_at).toBeInstanceOf(Date);
    expect(JSON.stringify({ folders: world.folders, media: world.media })).toBe(before);
    expect(notify).not.toHaveBeenCalled();
  });

  it('ENQUEUE_FAILED: if ending the batch also fails, one error line with step enqueue and the original error still reaches the client', async () => {
    enqueue.mockRejectedValue(new Error('redis down'));
    batchRepository.setEndState.mockRejectedValue(new Error('db gone'));

    await expect(remove(uuid(TARGET_ID), true)).rejects.toThrow('redis down');

    const lines = named('Folder delete batch not ended after a failed enqueue');
    expect(lines).toHaveLength(1);
    expect(lines[0].level).toBe('ERROR');
    expect(find(lines[0].entry, 'step')).toBe('enqueue');
    expect(find(lines[0].entry, 'batch_id')).toBe(500);
  });

  it('two delete requests on the same folder make two batches and two jobs with distinct batch ids', async () => {
    await remove(uuid(TARGET_ID), true);
    await remove(uuid(TARGET_ID), true);

    expect(enqueue.mock.calls.map(([dto]) => dto.batch_id)).toEqual([500, 501]);
  });
});

describe('delete_items=true: the job', () => {
  const notifications = () => notify.mock.calls.map(([payload]) => payload);
  const batchNotice = (batchId: number) => ({ type: 'BATCH_MEDIA_UPDATE', user_id: USER_ID, entity_id: batchId, read_at: null });

  it('AC-3/AC-6: marks only subtree media (rows remain, nothing moved), removes the tree, ends success with the count', async () => {
    const { response, job, batch } = await removeAndRun();

    expect(response).toEqual(QUEUED());
    expect(job).toEqual({ status: 'deleted', count: 3 });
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
    expect(repository.markSnapshotMediaForDeletion).toHaveBeenCalledWith(USER_ID, TARGET_ID, [101, 102, 103]);
    expect(world.folders.map((f) => f.id).sort((a, b) => a - b)).toEqual([1, 2, 20, 30]);
    expect(mediaRepository.moveFromFolders).not.toHaveBeenCalled();
    expect(mediaService.deleteManyForOwner).not.toHaveBeenCalled();
    // The folder went with the job, so its batch keeps the name and loses the id (SET NULL).
    expect(batch).toMatchObject({ status: 'success', count: 3, error_message: null, folder_id: null, folder_name: `${FOLDER_NAME}-${TARGET_ID}` });
    expect(batch.processed_at).toBeInstanceOf(Date);
  });

  it('round 3: one BATCH_MEDIA_UPDATE notification (entity_id = batch id) at start and at end, and no per-media DELETE_MEDIA', async () => {
    const { batch } = await removeAndRun();

    expect(notifications()).toEqual([batchNotice(batch.id), batchNotice(batch.id)]);
    expect(mediaService.announceDeletionMarks).toHaveBeenCalledTimes(1);
    expect(mediaService.announceDeletionMarks).toHaveBeenCalledWith(
      { id: USER_ID, public_id: USER_PUBLIC_ID },
      expect.arrayContaining([expect.objectContaining({ id: 101 })]),
      'folder',
      { notify: false },
    );
  });

  it('AC-7: an empty subtree is removed with no announce, and ends success with count 0', async () => {
    world.media = world.media.filter((m) => ![101, 102, 103].includes(m.id));

    const { job, batch } = await removeAndRun();

    expect(job).toEqual({ status: 'deleted', count: 0 });
    expect(world.folders.map((f) => f.id).sort((a, b) => a - b)).toEqual([1, 2, 20, 30]);
    expect(mediaService.announceDeletionMarks).not.toHaveBeenCalled();
    expect(batch).toMatchObject({ status: 'success', count: 0, error_message: null });
  });

  it('more than 50 media are all deleted by the job (no cap on the delete)', async () => {
    for (let id = 1000; id < 1060; id++) world.media.push({ id, user_id: USER_ID, folder_id: 12 });

    const { job, batch } = await removeAndRun();

    expect(job).toEqual({ status: 'deleted', count: 63 });
    expect(batch).toMatchObject({ status: 'success', count: 63 });
  });

  it('DELETE_INCOMPLETE: a snapshot item that cannot be marked keeps the live tree; a second delete finishes it', async () => {
    repository.markSnapshotMediaForDeletion.mockImplementationOnce(async (userId: number, folderId: number, snapshot: number[]) => {
      const ids = snapshot.filter((id) => id !== 102);
      const tree = subtreeOf(userId, folderId);
      return world.media
        .filter((m) => ids.includes(m.id) && m.user_id === userId && tree.includes(m.folder_id as number))
        .map((m) => {
          const newly_marked = !m.requested_to_delete_at;
          m.requested_to_delete_at ??= new Date('2026-12-03T00:00:00.000Z');
          return { id: m.id, user_id: m.user_id, public_id: `media-${m.id}`, requested_to_delete_at: m.requested_to_delete_at, newly_marked };
        });
    });

    const first = await removeAndRun();

    expect(first.job).toEqual({ status: 'incomplete', count: 2 });
    expect(first.batch).toMatchObject({ status: 'error', count: 2, error_message: 'DELETE_INCOMPLETE', folder_id: TARGET_ID });
    expect(subtreeOf(USER_ID, TARGET_ID)).toEqual([10, 11, 12]);
    expect(world.media.find((m) => m.id === 102)?.requested_to_delete_at).toBeNull();

    const second = await removeAndRun();

    expect(second.job).toEqual({ status: 'deleted', count: 3 });
    expect(second.batch).toMatchObject({ status: 'success', count: 3 });
    expect(world.folders.some((f) => [10, 11, 12].includes(f.id))).toBe(false);
  });

  it('AC-10 / DELETE_INCOMPLETE: media added after the job snapshot is neither deleted nor moved, and the folder is kept', async () => {
    repository.getSubtreeMediaIds.mockImplementationOnce(async (userId: number, id: number) => {
      const snapshot = mediaIn(userId, id);
      world.media.push({ id: 200, user_id: USER_ID, folder_id: 12 });
      return snapshot;
    });

    const { job, batch } = await removeAndRun();

    expect(job).toEqual({ status: 'incomplete', count: 3 });
    expect(batch).toMatchObject({ status: 'error', error_message: 'DELETE_INCOMPLETE' });
    expect(world.media.find((m) => m.id === 200)).toMatchObject({ folder_id: 12 });
    expect(world.media.find((m) => m.id === 200)?.requested_to_delete_at).toBeUndefined();
    expect(subtreeOf(USER_ID, TARGET_ID)).toEqual([10, 11, 12]);
    expect(repository.deleteById).not.toHaveBeenCalled();
  });

  it.each([
    ['snapshot', () => repository.getSubtreeMediaIds.mockRejectedValue(new Error('SECRETPATH'))],
    ['mark', () => repository.markSnapshotMediaForDeletion.mockRejectedValue(new Error('SECRETPATH'))],
    ['delete-folder', () => repository.deleteIfEmpty.mockRejectedValue(new Error('SECRETPATH'))],
  ])('DELETE_FAILED: a throw at %s ends the batch as error DELETE_FAILED and the job resolves (no rethrow)', async (_step, breakIt) => {
    await remove(uuid(TARGET_ID), true);
    breakIt();

    await expect(runQueuedJob()).resolves.toEqual({ status: 'failed' });

    expect(world.batches[0]).toMatchObject({ status: 'error', count: 0, error_message: 'DELETE_FAILED' });
    expect(notifications()).toHaveLength(2);
  });

  it('round 3: a batch that is no longer loading is skipped: nothing read, marked, deleted or notified', async () => {
    await remove(uuid(TARGET_ID), true);
    world.batches[0].status = 'success';

    await expect(runQueuedJob()).resolves.toEqual({ status: 'already-ended' });

    expect(repository.getSubtreeMediaIds).not.toHaveBeenCalled();
    expect(repository.markSnapshotMediaForDeletion).not.toHaveBeenCalled();
    expect(repository.deleteIfEmpty).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
    expect(subtreeOf(USER_ID, TARGET_ID)).toEqual([10, 11, 12]);
  });

  it('AC-13: a redelivered job after a completed run is skipped (already-ended), not re-run', async () => {
    await removeAndRun();
    notify.mockClear();
    repository.markSnapshotMediaForDeletion.mockClear();

    await expect(runQueuedJob()).resolves.toEqual({ status: 'already-ended' });
    expect(repository.markSnapshotMediaForDeletion).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it('FOLDER_NOT_FOUND: a folder deleted (delete_items=false) after the delete was queued ends the batch without touching the moved media', async () => {
    await remove(uuid(TARGET_ID), true);
    await remove(uuid(TARGET_ID), false);

    await expect(runQueuedJob()).resolves.toEqual({ status: 'folder-missing' });

    expect(world.batches[0]).toMatchObject({ status: 'error', count: 0, error_message: 'FOLDER_NOT_FOUND', folder_id: null });
    expect(repository.markSnapshotMediaForDeletion).not.toHaveBeenCalled();
    expect(world.media.filter((m) => [101, 102, 103].includes(m.id)).every((m) => m.folder_id === ROOT_ID && !m.requested_to_delete_at)).toBe(true);
    // Only the end notification: the job never started.
    expect(notifications()).toEqual([batchNotice(500)]);
  });

  it('AC-12: the job never reads the request user', async () => {
    await remove(uuid(TARGET_ID), true);
    const jobService = buildService();
    const spy = vi.spyOn(requestService, 'user', 'get');

    await jobService.removeFolderInJob(enqueue.mock.calls[0][0]);

    expect(spy).not.toHaveBeenCalled();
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
    for (const line of output) {
      expect(line.text).not.toContain(FOLDER_NAME);
      expect(line.text).not.toContain('SECRETPATH');
      expect(line.text).not.toContain(USER_PUBLIC_ID);
      expect(line.text).not.toContain('media_ids');
    }
    for (const line of deleteLines()) expect(find(line.entry, 'channel')).toBe('user-folders');
  };

  it('AC-3: a failed atomic mark in the job writes exactly one bounded "Folder delete failed" line with step and ids', async () => {
    await remove(uuid(TARGET_ID), true);
    repository.markSnapshotMediaForDeletion.mockRejectedValueOnce(new Error('SECRETPATH'));

    await expect(runQueuedJob()).resolves.toEqual({ status: 'failed' });

    const errors = named('Folder delete failed');
    expect(errors).toHaveLength(1);
    expect(errors[0].level).toBe('ERROR');
    expect(find(errors[0].entry, 'step')).toBe('mark');
    expect(find(errors[0].entry, 'user_id')).toBe(USER_ID);
    expect(find(errors[0].entry, 'folder_id')).toBe(TARGET_ID);
    expect(find(errors[0].entry, 'error_name')).toBe('Error');
    expect(deleteLines().some((line) => line.level === 'SUCCESS' || line.level === 'CRITICAL')).toBe(false);
    expectClean();
  });

  it('AC-16: a successful delete_items=true run logs queued (request), loading (job) and one "Folder deleted" success', async () => {
    const { batch } = await removeAndRun();

    expect(named('Folder delete queued')).toHaveLength(1);
    expect(find(named('Folder delete queued')[0].entry, 'batch_id')).toBe(batch.id);
    expect(find(named('Folder delete loading')[0].entry, 'media_count')).toBe(3);
    // The batch's own end is also a success on this logger; this checks the delete's "Folder deleted" line.
    const success = deleteLines().filter((line) => line.level === 'SUCCESS' && line.text.includes('Folder deleted'));
    expect(success).toHaveLength(1);
    expect(success[0].text).toContain('Folder deleted');
    expect(find(success[0].entry, 'delete_items')).toBe(true);
    expect(find(success[0].entry, 'deleted_count')).toBe(3);
    expect(deleteLines().some((line) => ['ERROR', 'WARN', 'CRITICAL'].includes(line.level))).toBe(false);
    expectClean();
  });

  it('AC-16: a successful delete_items=false delete writes one success line (unchanged)', async () => {
    await remove(uuid(TARGET_ID), false);

    const success = deleteLines().filter((line) => line.level === 'SUCCESS');
    expect(success).toHaveLength(1);
    expect(success[0].text).toContain('Folder deleted');
    expect(find(success[0].entry, 'delete_items')).toBe(false);
    expect(find(success[0].entry, 'moved')).toBe(3);
    expect(named('Folder delete started')).toHaveLength(1);
    expect(world.batches).toHaveLength(0);
    expect(deleteLines().some((line) => ['ERROR', 'WARN', 'CRITICAL'].includes(line.level))).toBe(false);
    expectClean();
  });

  it('AC-16: kept only because media arrived is a warn with step delete-folder', async () => {
    repository.deleteIfEmpty.mockResolvedValue(false);

    await removeAndRun();

    const [line, ...rest] = named('Folder delete incomplete');
    expect(rest).toHaveLength(0);
    expect(line.level).toBe('WARN');
    expect(find(line.entry, 'step')).toBe('delete-folder');
    expect(deleteLines().some((entry) => entry.level === 'ERROR')).toBe(false);
  });

  it.each([
    ['snapshot', () => repository.getSubtreeMediaIds.mockRejectedValue(new Error('SECRETPATH'))],
    ['mark', () => repository.markSnapshotMediaForDeletion.mockRejectedValue(new Error('SECRETPATH'))],
    ['delete-folder', () => repository.deleteIfEmpty.mockRejectedValue(new Error('SECRETPATH'))],
  ])('AC-16: an unexpected throw at %s in the job is logged at ERROR with no secret, and the job resolves', async (step, breakIt) => {
    await remove(uuid(TARGET_ID), true);
    breakIt();

    await expect(runQueuedJob()).resolves.toEqual({ status: 'failed' });

    const ended = output.filter((line) => line.text.includes('batch ended with an error'));
    expect(ended).toHaveLength(1);
    expect(ended[0].level).toBe('ERROR');
    expect(find(ended[0].entry, 'error_name')).toBe('Error');
    if (step !== 'snapshot') {
      // `deleteWithMedia` writes its own step line; the snapshot is taken before it.
      expect(find(named('Folder delete failed')[0].entry, 'step')).toBe(step);
    }
    expectClean();
  });

  it.each([
    ['ensure-root', () => repository.getRoot.mockRejectedValue(new Error('SECRETPATH'))],
    ['move-media', () => mediaRepository.moveFromFolders.mockRejectedValue(new Error('SECRETPATH'))],
    ['delete-folder', () => repository.deleteById.mockRejectedValue(new Error('SECRETPATH'))],
  ])('AC-16: an unexpected throw at %s (delete_items=false) writes one error line and rethrows (unchanged)', async (step, breakIt) => {
    breakIt();

    await expect(remove(uuid(TARGET_ID), false)).rejects.toThrow('SECRETPATH');

    const errors = deleteLines().filter((line) => line.level === 'ERROR');
    expect(errors).toHaveLength(1);
    expect(errors[0].text).toContain('Folder delete failed');
    expect(find(errors[0].entry, 'step')).toBe(step);
    expect(find(errors[0].entry, 'error_name')).toBe('Error');
    expectClean();
  });

  it('AC-16: the delete job ends DELETE_INCOMPLETE and FOLDER_NOT_FOUND at WARN and a finish failure at CRITICAL', async () => {
    repository.deleteIfEmpty.mockResolvedValueOnce(false);
    await removeAndRun();
    expect(output.filter((line) => line.text.includes('batch ended with an error')).map((line) => line.level)).toEqual(['WARN']);

    output.length = 0;
    await remove(uuid(TARGET_ID), true);
    await remove(uuid(TARGET_ID), false);
    await runQueuedJob();
    expect(output.filter((line) => line.text.includes('batch ended with an error')).map((line) => line.level)).toEqual(['WARN']);

    seed();
    output.length = 0;
    await remove(uuid(TARGET_ID), true);
    batchRepository.setEndState.mockRejectedValueOnce(new Error('db gone'));
    await expect(runQueuedJob()).resolves.toEqual({ status: 'deleted', count: 3 });
    const notRecorded = output.filter((line) => line.text.includes('end not recorded'));
    expect(notRecorded.map((line) => line.level)).toEqual(['CRITICAL']);
    expect(find(notRecorded[0].entry, 'step')).toBe('finish');
  });

  it('logging (flow tracing): the delete job\'s end lines carry the delete flow\'s operation, not the edit\'s', async () => {
    await removeAndRun();

    const ended = output.filter((line) => line.text.includes('batch ended'));
    expect(ended).toHaveLength(1);
    expect(find(ended[0].entry, 'operation')).toBe('user-folder-delete');
  });

  it('AC-16: an enqueue failure writes no delete error line (the exception filter reports it) and ends the batch', async () => {
    enqueue.mockRejectedValue(new Error('redis down'));

    await expect(remove(uuid(TARGET_ID), true)).rejects.toThrow();

    expect(deleteLines().filter((line) => line.level === 'ERROR')).toHaveLength(0);
    expect(world.batches[0].error_message).toBe('ENQUEUE_FAILED');
    expectClean();
  });

  it('AC-16: the 401, 404 and 400 refusals write no delete line and record no batch', async () => {
    await expect(remove(uuid(555), true)).rejects.toThrow();
    await expect(remove(uuid(ROOT_ID), true)).rejects.toThrow();
    await expect(as(null, async () => buildService().remove(USER_ID, uuid(TARGET_ID), true))).rejects.toThrow();

    expect(deleteLines()).toHaveLength(0);
    expect(world.batches).toHaveLength(0);
  });
});
