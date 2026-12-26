import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { JobDispatcher } from '@repo/messaging/job-dispatcher';
import { BatchMediaUpdatesService } from '../../batch-media-updates/batch-media-updates.service';
import { RequestService } from 'src/common/services/request.service';
import { DeleteUserFolderRequest } from '../requests/delete-user-folder.request';
import { UserFoldersService } from '../user-folders.service';
import { MediaRepository } from '../../media/media.repository';
import { requestStorage } from 'src/common/services/request-storage';
import { UserFoldersRepository } from '../user-folders.repository';

const mockRaw = vi.fn();
vi.mock('@repo/database/facades', () => ({ Query: { raw: (...args: unknown[]) => mockRaw(...args) } }));

const USER_ID = 7;
const USER_PUBLIC_ID = 'owner-public-id';
const FOLDER_ID = 10;
const CHILD_ID = 11;
const ROOT_ID = 1;
const OWNER = { id: USER_ID, public_id: USER_PUBLIC_ID, role: { name: 'USER' } };
const FOLDER_PUBLIC_ID = '3f0c7a52-6d0e-4c0e-9a55-0d6f6d1b2a10';

type MediaRow = {
  id: number;
  user_id: number;
  folder_id: number;
  public_id: string;
  requested_to_delete_at: Date | null;
};

const logger = {
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  success: vi.fn(),
  critical: vi.fn(),
};

describe('folder deletion probe regressions', () => {
  it('AC-17: the actual ValidationPipe rejects an array-shaped delete_items value', async () => {
    const pipe = new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: false });

    await expect(pipe.transform(
      { delete_items: ['1'] },
      { type: 'query', metatype: DeleteUserFolderRequest } as never,
    )).rejects.toBeInstanceOf(BadRequestException);
  });

  it('AC-5: media moved out during a long folder deletion is not tombstoned by the later mark', async () => {
    const media = new Map<number, MediaRow>([
      [101, { id: 101, user_id: USER_ID, folder_id: FOLDER_ID, public_id: 'media-101', requested_to_delete_at: null }],
      [102, { id: 102, user_id: USER_ID, folder_id: CHILD_ID, public_id: 'media-102', requested_to_delete_at: null }],
    ]);
    let folderExists = true;
    let signalSnapshot!: () => void;
    let releaseSnapshot!: () => void;
    const snapshotTaken = new Promise<void>((resolve) => { signalSnapshot = resolve; });
    const snapshotGate = new Promise<void>((resolve) => { releaseSnapshot = resolve; });
    const folders = {
      getOwned: vi.fn(async () => folderExists
        ? { id: FOLDER_ID, public_id: FOLDER_PUBLIC_ID, name: 'target', is_root: false, user_id: USER_ID, folder_id: ROOT_ID }
        : null),
      getSubtreeMediaIds: vi.fn(async () => {
        const snapshot = [...media.values()]
          .filter((item) => [FOLDER_ID, CHILD_ID].includes(item.folder_id))
          .map((item) => item.id);
        signalSnapshot();
        await snapshotGate;
        return snapshot;
      }),
      markSnapshotMediaForDeletion: vi.fn(async (_userId: number, _folderId: number, snapshot: number[]) =>
        [...media.values()]
          .filter((item) => snapshot.includes(item.id) && [FOLDER_ID, CHILD_ID].includes(item.folder_id))
          .map((item) => {
            const newly_marked = item.requested_to_delete_at === null;
            item.requested_to_delete_at ??= new Date('2026-12-03T00:00:00.000Z');
            return { ...item, newly_marked };
          }),
      ),
      deleteIfEmpty: vi.fn(async () => {
        const live = [...media.values()].some(
          (item) => [FOLDER_ID, CHILD_ID].includes(item.folder_id) && item.requested_to_delete_at === null,
        );
        if (live) return false;
        folderExists = false;
        return true;
      }),
    };
    const mediaService = { announceDeletionMarks: vi.fn().mockResolvedValue(undefined), invalidateDuplicateCache: vi.fn() };
    const mediaRepository = { moveFromFolders: vi.fn() };
    const requestService = {
      get user() { return OWNER; },
      log: () => logger,
      traceCarrier: () => ({ id: () => 'folder-probe-trace' }),
    };
    // Round 3: the request records a DELETE batch and queues; the snapshot is taken by the job.
    let batch: Record<string, unknown> | null = null;
    const batchRepository = {
      create: vi.fn(async (data: Record<string, unknown>) => (batch = { id: 77, error_message: null, ...data })),
      findById: vi.fn(async () => (batch ? { ...batch, folder_id: folderExists ? batch.folder_id : null } : null)),
      setEndState: vi.fn(async (_id: number, data: Record<string, unknown>) => { Object.assign(batch!, data); }),
    };
    const enqueue = vi.spyOn(JobDispatcher, 'createDeleteUserFolderJob').mockResolvedValue(undefined);
    vi.spyOn(JobDispatcher, 'createOrUpdateUserNotificationJob').mockResolvedValue(undefined as never);
    const service = new UserFoldersService(
      folders as never,
      mediaService as never,
      mediaRepository as never,
      requestService as never,
      new BatchMediaUpdatesService(batchRepository as never),
    );

    await requestStorage.run(
      { requestId: 'folder-probe-trace', user: OWNER, method: 'DELETE' } as never,
      () => service.remove(USER_ID, FOLDER_PUBLIC_ID, true),
    );
    const deletion = service.removeFolderInJob(enqueue.mock.calls[0][0]);
    await snapshotTaken;

    // The snapshot has both ids, but a move commits before the atomic subtree-membership mark.
    media.get(102)!.folder_id = 20;
    releaseSnapshot();
    const result = await deletion;

    expect(result).toEqual({ status: 'deleted', count: 1 });
    expect(batch).toMatchObject({ status: 'success', count: 1 });
    expect(folders.markSnapshotMediaForDeletion).toHaveBeenCalledWith(USER_ID, FOLDER_ID, [101, 102]);
    expect(media.get(101)?.requested_to_delete_at).toBeInstanceOf(Date);
    expect(media.get(102)).toMatchObject({ folder_id: 20, requested_to_delete_at: null });
    expect(mediaService.announceDeletionMarks).toHaveBeenCalledWith(
      { id: USER_ID, public_id: USER_PUBLIC_ID },
      [expect.objectContaining({ id: 101 })],
      'folder',
      { notify: false },
    );
    vi.restoreAllMocks();
  });

  it('AC-5: a move requested after the mark filters the tombstone out of the write', async () => {
    const wheres: unknown[][] = [];
    const chain = {
      whereIn: vi.fn(() => chain),
      where: vi.fn((...args: unknown[]) => { wheres.push(args); return chain; }),
      update: vi.fn().mockResolvedValue({ rowCount: 0 }),
    };
    const repository = new MediaRepository({ pagination: null } as unknown as RequestService);
    vi.spyOn(repository as never, 'query').mockReturnValue(chain as never);

    await expect(repository.moveToFolder(USER_ID, [101], 20)).resolves.toBe(0);

    expect(wheres).toContainEqual(['requested_to_delete_at', 'IS', null]);
    expect(chain.update).toHaveBeenCalledWith(['folder_id'], [20]);
  });

  it('AC-5: the recursive mark is owner/snapshot scoped and rechecks subtree membership in its atomic UPDATE', async () => {
    mockRaw.mockReset().mockResolvedValue({
      rows: [{
        id: 101,
        user_id: USER_ID,
        public_id: 'media-101',
        requested_to_delete_at: new Date('2026-12-03T00:00:00.000Z'),
        newly_marked: true,
      }],
    });
    const repository = new UserFoldersRepository();

    await expect(repository.markSnapshotMediaForDeletion(USER_ID, FOLDER_ID, [101, 102])).resolves.toMatchObject([
      { id: 101, newly_marked: true },
    ]);

    const [statement, params] = mockRaw.mock.calls[0] as [string, unknown[]];
    const sql = statement.replace(/\s+/g, ' ');
    expect(params).toEqual([FOLDER_ID, USER_ID, [101, 102]]);
    expect(sql).toMatch(/WITH RECURSIVE subtree AS/);
    expect(sql).toMatch(/m\.user_id = \$2 AND m\.id = ANY\(\$3::int\[\]\)/);
    expect(sql).toMatch(/m\.folder_id IN \(SELECT id FROM subtree\)/);
    expect(sql).toMatch(/m\.requested_to_delete_at IS NULL AND m\.folder_id IN \(SELECT id FROM subtree\)/);
  });
});
