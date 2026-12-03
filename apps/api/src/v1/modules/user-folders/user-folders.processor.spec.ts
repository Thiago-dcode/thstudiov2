import { JOB_DELETE_USER_FOLDER, USER_FOLDERS_QUEUE } from '@repo/common-lib/constants/queues';
import { consoleRequestService } from 'src/common/testing/console-logger';
import { UserFoldersProcessor } from './user-folders.processor';
import { UserFoldersService } from './user-folders.service';

const DATA = { user_id: 7, user_public_id: 'user-public-uuid', folder_id: 10, media_ids: [91001, 91002] };

const repository = {
  getSubtreeMediaIds: jest.fn(),
  markSnapshotMediaForDeletion: jest.fn(),
  deleteIfEmpty: jest.fn(),
  getOwned: jest.fn(),
};
const mediaService = { announceDeletionMarks: jest.fn(), deleteManyForOwner: jest.fn() };
const requestService = consoleRequestService();

type Line = { level: string; text: string; entry: Record<string, unknown> };
let output: Line[] = [];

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
const flowLines = () => output.filter((line) => find(line.entry, 'operation') === 'user-folder-delete');
const at = (level: string) => flowLines().filter((line) => line.level === level);

const run = ({ attemptsMade = 0, name = JOB_DELETE_USER_FOLDER as string } = {}) => {
  const service = new UserFoldersService(repository as never, mediaService as never, {} as never, requestService);
  return new UserFoldersProcessor(service).process({
    id: 'job-1',
    name,
    queueName: USER_FOLDERS_QUEUE,
    data: DATA,
    attemptsMade,
    opts: { attempts: 3 },
  } as never);
};

const failedMedia = () => {
  repository.deleteIfEmpty.mockResolvedValue(false);
};

beforeEach(() => {
  jest.restoreAllMocks();
  jest.resetAllMocks();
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
  repository.getSubtreeMediaIds.mockResolvedValue([91001, 91002]);
  repository.markSnapshotMediaForDeletion.mockImplementation(async (_userId: number, _folderId: number, ids: number[]) => {
    if (await repository.getOwned(DATA.user_id, { id: DATA.folder_id }) === null) return [];
    return ids.map((id) => ({
      id,
      user_id: DATA.user_id,
      public_id: `media-${id}`,
      requested_to_delete_at: new Date(),
      newly_marked: true,
    }));
  });
  repository.getOwned.mockResolvedValue({ id: 10 });
  repository.deleteIfEmpty.mockResolvedValue(true);
  mediaService.announceDeletionMarks.mockResolvedValue(undefined);
  mediaService.deleteManyForOwner.mockResolvedValue({ deleted: [91001, 91002], errors: [] });
});

afterAll(() => jest.restoreAllMocks());

describe('UserFoldersProcessor', () => {
  it('AC-16: a successful job writes one success line and nothing at error or critical', async () => {
    await expect(run()).resolves.toMatchObject({ status: 'deleted' });

    expect(at('SUCCESS')).toHaveLength(1);
    expect(at('ERROR')).toHaveLength(0);
    expect(at('CRITICAL')).toHaveLength(0);
  });

  it('AC-13: a job for a folder that is already gone succeeds as a no-op', async () => {
    repository.getSubtreeMediaIds.mockResolvedValue([]);
    repository.deleteIfEmpty.mockResolvedValue(false);
    repository.getOwned.mockResolvedValue(null);

    await expect(run({ attemptsMade: 1 })).resolves.toEqual({ status: 'deleted', deleted: [], errors: [] });

    expect(mediaService.deleteManyForOwner).not.toHaveBeenCalled();
    expect(repository.getOwned).toHaveBeenCalledWith(7, { id: 10 });
  });

  it.each([0, 1])('AC-14/AC-16: live media keeps the folder and is retried; attempt after %s failures is not critical', async (attemptsMade) => {
    failedMedia();

    await expect(run({ attemptsMade })).rejects.toThrow();

    expect(at('CRITICAL')).toHaveLength(0);
    expect(at('WARN')).toHaveLength(1);
  });

  it('AC-16: the final incomplete attempt leaves permanent failure logging to GlobalProcessor', async () => {
    failedMedia();

    await expect(run({ attemptsMade: 2 })).rejects.toThrow();

    expect(at('CRITICAL')).toHaveLength(0);
    for (const line of flowLines()) {
      expect(line.text).not.toContain('SECRETPATH');
      expect(line.text).not.toContain(DATA.user_public_id);
      expect(line.text).not.toContain('91002');
    }
  });

  it('AC-16: an unexpected throw is handled by GlobalProcessor and always rethrown', async () => {
    repository.markSnapshotMediaForDeletion.mockRejectedValue(new TypeError('SECRETPATH'));

    await expect(run({ attemptsMade: 0 })).rejects.toThrow('SECRETPATH');
    expect(at('CRITICAL')).toHaveLength(0);

    await expect(run({ attemptsMade: 2 })).rejects.toThrow('SECRETPATH');
    expect(at('CRITICAL')).toHaveLength(0);
    for (const line of flowLines()) expect(line.text).not.toContain('SECRETPATH');
  });

  it.each([0, 2])('AC-14: live media keeps the folder and retries (attemptsMade %s)', async (attemptsMade) => {
    repository.deleteIfEmpty.mockResolvedValue(false);

    await expect(run({ attemptsMade })).rejects.toThrow('live media remains');

    expect(at('WARN')).toHaveLength(1);
    expect(at('WARN')[0].text).toContain('Folder delete incomplete');
    expect(at('CRITICAL')).toHaveLength(0);
  });

  it('AC-14: failed deletes whose folder is nevertheless gone do not throw', async () => {
    failedMedia();
    repository.getOwned.mockResolvedValue(null);

    await expect(run()).resolves.toMatchObject({ status: 'deleted' });
  });

  it('AC-12: an unknown job name throws', async () => {
    await expect(run({ name: 'something-else' })).rejects.toThrow('something-else');
    expect(mediaService.deleteManyForOwner).not.toHaveBeenCalled();
  });
});
