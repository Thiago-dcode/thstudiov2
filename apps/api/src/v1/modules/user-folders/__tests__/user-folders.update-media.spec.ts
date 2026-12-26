import { BadRequestException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { JobDispatcher } from '@repo/messaging/job-dispatcher';
import { consoleLogger } from 'src/common/testing/console-logger';
import type { UpdateFolderMediaRequest } from '../requests/update-folder-media.request';
import { UserFoldersService } from '../user-folders.service';

const USER_ID = 7;
const FOLDER_ID = 42;
const PUBLIC_ID = '3f0c7a52-6d0e-4c0e-9a55-0d6f6d1b2a11';
const FOLDER = { id: FOLDER_ID, public_id: PUBLIC_ID, name: 'Trips', is_root: false, user_id: USER_ID, folder_id: 1 };
const CARRIER = { trace_id: 'trace-1' };

const folders = {
  getOwned: vi.fn(),
  getLiveMediaIds: vi.fn(),
};
const mediaRepository = { updateFieldsByIds: vi.fn(), attach: vi.fn() };
const batchMediaUpdates = { create: vi.fn() };
const BATCH_ID = 99;
// Only the field check is needed on the request path; the writes must never run there.
const mediaService = {
  batchUpdateFields: (update: Record<string, unknown>) => {
    const fields = Object.entries(update).filter(([, value]) => value !== undefined).map(([key]) => key);
    if (!fields.length) throw new BadRequestException('Nothing to update');
    return fields;
  },
  updateManyInFolder: vi.fn(),
};

let caller: { id: number } | null = { id: USER_ID };
const requestService = {
  get user() {
    return caller;
  },
  log: (channel: string, { operation }: { operation?: string } = {}) =>
    consoleLogger({ defaultOptions: (operation ? { channel, operation } : { channel }) as never }),
  traceCarrier: () => CARRIER,
};

const build = () =>
  new UserFoldersService(folders as never, mediaService as never, mediaRepository as never, requestService as never, batchMediaUpdates as never);

const body = (over: Partial<UpdateFolderMediaRequest> = {}): UpdateFolderMediaRequest =>
  ({ include_children: false, update: { is_active: false }, ...over }) as UpdateFolderMediaRequest;

describe('UserFoldersService.updateMedia (queued)', () => {
  let enqueue: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    caller = { id: USER_ID };
    folders.getOwned.mockResolvedValue(FOLDER);
    batchMediaUpdates.create.mockResolvedValue({ id: BATCH_ID });
    enqueue = vi.spyOn(JobDispatcher, 'createUpdateFolderMediaJob').mockResolvedValue(undefined);
  });

  afterEach(() => {
    enqueue.mockRestore();
  });

  it('AC-1/AC-2: records the batch, returns queued and enqueues one job with the batch id and the trace carrier, writing no media', async () => {
    const result = await build().updateMedia(USER_ID, PUBLIC_ID, body({ include_children: true }));

    expect(result).toEqual({ queued: true });
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(batchMediaUpdates.create).toHaveBeenCalledWith({
      user_id: USER_ID,
      folder_id: FOLDER_ID,
      folder_name: 'Trips',
      action: 'EDIT',
      include_children: true,
    });
    expect(enqueue).toHaveBeenCalledWith({ batch_id: BATCH_ID, update: { is_active: false } }, CARRIER);
    expect(mediaRepository.updateFieldsByIds).not.toHaveBeenCalled();
    expect(mediaRepository.attach).not.toHaveBeenCalled();
    expect(mediaService.updateManyInFolder).not.toHaveBeenCalled();
  });

  it('round 2: the request does not check for media: an empty folder is queued (the job ends it NO_MEDIA), no media query runs', async () => {
    folders.getLiveMediaIds.mockResolvedValue([]);

    await expect(build().updateMedia(USER_ID, PUBLIC_ID, body())).resolves.toEqual({ queued: true });

    expect(folders.getLiveMediaIds).not.toHaveBeenCalled();
    expect(batchMediaUpdates.create).toHaveBeenCalledTimes(1);
    expect(enqueue).toHaveBeenCalledTimes(1);
  });

  it('round 3: the EDIT batch row snapshots the folder name, even for the root', async () => {
    folders.getOwned.mockResolvedValue({ ...FOLDER, is_root: true, name: 'Library' });

    await build().updateMedia(USER_ID, PUBLIC_ID, body({ include_children: true }));

    expect(batchMediaUpdates.create).toHaveBeenCalledWith({
      user_id: USER_ID,
      folder_id: FOLDER_ID,
      folder_name: 'Library',
      action: 'EDIT',
      include_children: true,
    });
  });

  it('AC-3: a missing or foreign folder is 404 and enqueues nothing', async () => {
    folders.getOwned.mockResolvedValue(null);

    await expect(build().updateMedia(USER_ID, PUBLIC_ID, body())).rejects.toThrow(NotFoundException);
    expect(batchMediaUpdates.create).not.toHaveBeenCalled();
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('AC-4: an empty update is 400 Nothing to update and enqueues nothing', async () => {
    await expect(build().updateMedia(USER_ID, PUBLIC_ID, body({ update: {} as never }))).rejects.toThrow(
      'Nothing to update',
    );
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('AC-5: a caller that is not the owner is 401 and enqueues nothing', async () => {
    caller = { id: USER_ID + 1 };

    await expect(build().updateMedia(USER_ID, PUBLIC_ID, body())).rejects.toThrow(UnauthorizedException);
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('AC-1: the request creates no notification (neither queued nor written)', async () => {
    const notify = vi.spyOn(JobDispatcher, 'createOrUpdateUserNotificationJob').mockResolvedValue(undefined as never);

    await build().updateMedia(USER_ID, PUBLIC_ID, body());

    expect(notify).not.toHaveBeenCalled();
    notify.mockRestore();
  });

  it('AC-1: validation runs before the batch row: a rejected request inserts no batch', async () => {
    await expect(build().updateMedia(USER_ID, PUBLIC_ID, body({ update: {} as never }))).rejects.toThrow('Nothing to update');
    caller = { id: USER_ID + 1 };
    await expect(build().updateMedia(USER_ID, PUBLIC_ID, body())).rejects.toThrow(UnauthorizedException);

    expect(batchMediaUpdates.create).not.toHaveBeenCalled();
  });

  it('AC-2: two identical valid requests insert two batches and enqueue two jobs', async () => {
    batchMediaUpdates.create.mockResolvedValueOnce({ id: 1 }).mockResolvedValueOnce({ id: 2 });

    await build().updateMedia(USER_ID, PUBLIC_ID, body());
    await build().updateMedia(USER_ID, PUBLIC_ID, body());

    expect(batchMediaUpdates.create).toHaveBeenCalledTimes(2);
    expect(enqueue.mock.calls.map(([dto]) => (dto as { batch_id: number }).batch_id)).toEqual([1, 2]);
  });

  it('AC-1 / logging: one info "Folder media batch queued" line with ids and field key names only', async () => {
    const output: string[] = [];
    const spy = vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => { output.push(args.map(String).join(' ')); });

    await build().updateMedia(USER_ID, PUBLIC_ID, body({ update: { title: 'SECRETTITLE', is_active: true } as never }));

    const queued = output.filter((line) => line.includes('Folder media batch queued'));
    expect(queued).toHaveLength(1);
    const entry = JSON.parse(queued[0]);
    expect(JSON.stringify(entry)).toContain('"operation":"update-folder-media"');
    expect(JSON.stringify(entry)).toContain(`"batch_id":${BATCH_ID}`);
    expect(output.join('\n')).not.toContain('SECRETTITLE');
    expect(output.join('\n')).not.toContain('Trips');
    spy.mockRestore();
  });

});
