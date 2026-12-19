// ops-cli plan AC-12 (trace): db:backup, media:thumbnails and media:thumbnail pass
// opscliTraceCarrier() to JobDispatcher, so each enqueue made during an opscli run carries the run id
// in `opts.telemetry` and its enqueue line is written under service `opscli`.
//
// Real: the scripts, `audited`, JobDispatcher, the message service (in-memory adapter) and enqueueJob(s).
// Mocked boundaries: the DB client, BullMQ's Queue/QueueEvents (db:backup uses them directly), the
// Redis log buffer (captured), console output.
vi.mock('@repo/common-lib/config', () => ({ config: () => ({ redis: { url: 'redis://stub' } }) }));
vi.mock('@repo/logging/utils/console', () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), success: vi.fn(), log: vi.fn() },
}));

const { rawQuery, bullAdds } = vi.hoisted(() => ({
  rawQuery: vi.fn(),
  bullAdds: [] as { name: string; data: unknown; opts: Record<string, any> }[],
}));
// ops has no direct bullmq dependency, so a bare vi.mock('bullmq') here would resolve to nothing;
// mock the copy JobDispatcher (@repo/messaging) actually loads.

vi.mock('@repo/database', () => ({ killClient: vi.fn(async () => undefined) }));
vi.mock('@repo/database/facades', () => ({ Query: { raw: rawQuery } }));
vi.mock('@repo/database/cli', () => ({ connectDb: vi.fn(async () => undefined) }));
vi.mock('../../../../../messaging/node_modules/bullmq', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  class Queue {
    constructor(readonly name: string) {}
    async add(name: string, data: unknown, opts: Record<string, any>) {
      bullAdds.push({ name, data, opts });
      return { id: opts.jobId, name, opts, waitUntilFinished: async () => ({ status: 'skipped', reason: 'not production' }) };
    }
    async close() {}
  }
  class QueueEvents {
    async waitUntilReady() {}
    async close() {}
  }
  return { ...actual, Queue, QueueEvents };
});

import { logBuffer } from '@repo/logging/config/logging';
import type { LogEntry } from '@repo/logging/config/logging';
import { FactoryMessageService } from '@repo/messaging/services/message-service';
import { MEDIA_THUMBNAIL_QUEUE, BACKUP_QUEUE } from '@repo/common-lib/constants/queues';
import { audited } from '../../../bin/opscli-audit';
import { generateUserThumbnails } from '../generate-user-thumbnails';
import { generateMediaThumbnail } from '../generate-media-thumbnail';
import { backupDatabase } from '../backup';

const MESSAGING_KEY = Symbol.for('@repo/backend-lib/messaging');

type StoreAdd = { queue: string; name: string; opts: Record<string, any> };

const traceIdOf = (opts: Record<string, any> | undefined): string | null => {
  const raw = opts?.telemetry?.metadata;
  return typeof raw === 'string' ? (JSON.parse(raw) as { id?: string }).id ?? null : null;
};

describe('opscli trace carrier reaches the enqueued jobs (AC-12)', () => {
  let added: LogEntry[];
  let storeAdds: StoreAdd[];

  beforeEach(() => {
    added = [];
    storeAdds = [];
    bullAdds.length = 0;
    vi.spyOn(logBuffer, 'add').mockImplementation((_ctx, entry) => {
      added.push(entry);
    });
    vi.spyOn(logBuffer, 'settle').mockResolvedValue(undefined);
    // The process-wide message service, on the in-memory adapter (what `messaging()` would build).
    const service = FactoryMessageService.create({ driver: 'memory' });
    const store = (service.producer as unknown as { store: { add: (...a: any[]) => unknown } }).store;
    const realAdd = store.add.bind(store);
    store.add = (queue: string, name: string, data: unknown, opts: Record<string, any>) => {
      storeAdds.push({ queue, name, opts });
      return realAdd(queue, name, data, opts);
    };
    (globalThis as Record<symbol, unknown>)[MESSAGING_KEY] = service;
    // The scripts end with process.exit; it never returns.
    vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
      throw Object.assign(new Error(`exit ${code}`), { name: 'ProcessExit', code });
    }) as never);
  });
  afterEach(() => {
    delete (globalThis as Record<symbol, unknown>)[MESSAGING_KEY];
    vi.restoreAllMocks();
  });

  const runId = () => added.find((e) => e.message === 'opscli command started')!.id;

  it('AC-12: media:thumbnails — every queued job carries the run id in opts.telemetry, and "Jobs enqueued" is written under service opscli with that id', async () => {
    rawQuery
      .mockResolvedValueOnce({ rows: [{ id: 5, username: 'alice' }] })
      .mockResolvedValueOnce({
        rows: [
          { id: 11, public_id: 'a', thumbnail: 't/a.webp' },
          { id: 12, public_id: 'b', thumbnail: 't/b.webp' },
        ],
      });
    // The mocked exit(0) throws inside the script's try, so its catch turns it into exit(1): an
    // artefact of the mock. The enqueue happened before it, which is what this test checks.
    await audited('media:thumbnails', () => generateUserThumbnails({ userId: 5, dryRun: false }))().catch(() => undefined);

    const id = runId();
    expect(storeAdds.map((a) => [a.queue, a.opts.jobId])).toEqual([
      [MEDIA_THUMBNAIL_QUEUE, 'regenerate-media-thumbnail-11'],
      [MEDIA_THUMBNAIL_QUEUE, 'regenerate-media-thumbnail-12'],
    ]);
    for (const a of storeAdds) expect(traceIdOf(a.opts)).toBe(id);

    const enqueued = added.filter((e) => e.operation === 'enqueue');
    expect(enqueued).toHaveLength(1);
    expect(enqueued[0]).toMatchObject({ message: 'Jobs enqueued', service: 'opscli', channel: 'queue', id });
  });

  it('AC-12: media:thumbnail — the single job carries the run id, and its enqueue line is service opscli', async () => {
    rawQuery.mockResolvedValueOnce({
      rows: [{ id: 7, public_id: 'p', thumbnail: 't/p.webp', status: 'COMPLETED', media_type: 'IMAGE', eligible: true }],
    });
    await audited('media:thumbnail', () => generateMediaThumbnail({ mediaId: 7, dryRun: false }))().catch(() => undefined);

    const id = runId();
    expect(storeAdds).toHaveLength(1);
    expect(storeAdds[0]).toMatchObject({ queue: MEDIA_THUMBNAIL_QUEUE, opts: { jobId: 'regenerate-media-thumbnail-7' } });
    expect(traceIdOf(storeAdds[0].opts)).toBe(id);
    const enqueued = added.filter((e) => e.operation === 'enqueue');
    expect(enqueued).toHaveLength(1);
    expect(enqueued[0]).toMatchObject({ service: 'opscli', channel: 'queue', id });
  });

  it('AC-12: db:backup — the backup job carries the run id in opts.telemetry, and "Job enqueued" is service opscli', async () => {
    await audited('db:backup', () => backupDatabase())().catch(() => undefined);

    const id = runId();
    expect(bullAdds).toHaveLength(1);
    expect(bullAdds[0].opts.jobId).toMatch(/^database-backup-manual-/);
    expect(traceIdOf(bullAdds[0].opts)).toBe(id);
    const enqueued = added.filter((e) => e.operation === 'enqueue');
    expect(enqueued).toHaveLength(1);
    expect(enqueued[0]).toMatchObject({
      message: 'Job enqueued',
      service: 'opscli',
      channel: 'queue',
      id,
      extraInfo: expect.objectContaining({ queue: BACKUP_QUEUE }),
    });
  });

  it('AC-12: a dry run queues nothing and writes no enqueue line', async () => {
    rawQuery
      .mockResolvedValueOnce({ rows: [{ id: 5, username: 'alice' }] })
      .mockResolvedValueOnce({ rows: [{ id: 11, public_id: 'a', thumbnail: 't/a.webp' }] });
    await audited('media:thumbnails', () => generateUserThumbnails({ userId: 5, dryRun: true }))().catch(() => undefined);
    expect(storeAdds).toEqual([]);
    expect(added.filter((e) => e.operation === 'enqueue')).toEqual([]);
  });
});
