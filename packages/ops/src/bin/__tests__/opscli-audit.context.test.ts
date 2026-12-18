vi.mock('@repo/common-lib/config', () => ({ config: () => ({ redis: { url: 'redis://stub' } }) }));

import type { LogEntry } from '@repo/logging/config/logging';

// AC-26: opscli's `request` is `{ command }` only while a command runs. A line logged before
// any run (a carrier built at import, a script's enqueue) has no `request` and an empty id.
// `run` is module state, so each case loads a fresh copy of opscli-audit.

type Loaded = {
  audited: typeof import('../opscli-audit').audited;
  opscliTraceCarrier: typeof import('../opscli-audit').opscliTraceCarrier;
  enqueueJob: typeof import('@repo/messaging/utils').enqueueJob;
  readJobTrace: typeof import('@repo/messaging/utils').readJobTrace;
  logBuffer: typeof import('@repo/logging/config/logging').logBuffer;
};

const load = async (): Promise<Loaded> => {
  // Fresh module graph per call, so each load sees its own logBuffer and audit state.
  vi.resetModules();
  const audit = await import('../opscli-audit');
  const utils = await import('@repo/messaging/utils');
  const logging = await import('@repo/logging/config/logging');
  return {
    audited: audit.audited,
    opscliTraceCarrier: audit.opscliTraceCarrier,
    enqueueJob: utils.enqueueJob,
    readJobTrace: utils.readJobTrace,
    logBuffer: logging.logBuffer,
  };
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const fakeQueue = () => {
  const add = vi.fn(async (name: string, data: unknown, opts: unknown) => ({ id: 'j1', name, data, opts }));
  return { name: 'media', add } as any;
};

describe('opscli log context', () => {
  let added: LogEntry[];
  let mod: Loaded;

  beforeEach(async () => {
    mod = await load();
    added = [];
    vi.spyOn(mod.logBuffer, 'add').mockImplementation((_logContext, entry) => void added.push(entry));
    vi.spyOn(mod.logBuffer, 'settle').mockResolvedValue(undefined);
  });
  afterEach(() => vi.restoreAllMocks());

  it('AC-26: a line logged outside a run (through the carrier) is service opscli, has no request key and id ""', async () => {
    const queue = fakeQueue();
    await mod.enqueueJob(queue, 'demo-job', {}, undefined, mod.opscliTraceCarrier());

    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ service: 'opscli', channel: 'queue', operation: 'enqueue', id: '' });
    expect(added[0]).not.toHaveProperty('request');
    // with no run there is no trace to hand to the job
    expect(mod.readJobTrace({ opts: queue.add.mock.calls[0][2] })).toBeNull();
  });

  it('AC-26: the carrier built BEFORE the run reads the run id and command when the line is written', async () => {
    const carrier = mod.opscliTraceCarrier(); // built first, as the scripts do
    const queue = fakeQueue();
    await mod.audited('db:backup', async () => {
      await mod.enqueueJob(queue, 'demo-job', {}, undefined, carrier);
    })();

    const [started, enqueued, finished] = added;
    expect(added.map((e) => e.message)).toEqual(['opscli command started', 'Job enqueued', 'opscli command finished']);
    expect(started.id).toMatch(UUID);
    // the same run id and the same `{ command }` request on all three lines, enqueue included
    for (const entry of added) {
      expect(entry.id).toBe(started.id);
      expect(entry.service).toBe('opscli');
      expect(entry.request).toEqual({ command: 'db:backup' });
    }
    expect(enqueued).toMatchObject({ channel: 'queue', operation: 'enqueue' });
    expect(started).toMatchObject({ channel: 'system', operation: 'db:backup' });
    expect(finished).toMatchObject({ channel: 'system', operation: 'db:backup' });
    // the enqueued job carries the run id into the worker
    expect(mod.readJobTrace({ opts: queue.add.mock.calls[0][2] })).toEqual({ id: started.id });
  });

  it('AC-26: the request holds only the command, never the logged arguments', async () => {
    await mod.audited('db:x', async () => undefined, ['name'])('someone', { allowProduction: true, user: '2' });
    expect(added[0].extraInfo).toMatchObject({ name: 'someone', allow_production: true, user: 2 });
    for (const entry of added) expect(entry.request).toEqual({ command: 'db:x' });
  });

  it('AC-26: a secret passed as an argument (not on the allow-list) is neither logged nor in request', async () => {
    await mod.audited('db:x', async () => undefined, ['password'])('hunter2', { databaseUrl: 'postgres://u:pw@h/db' });
    expect(JSON.stringify(added)).not.toMatch(/hunter2|postgres:\/\//);
  });
});
