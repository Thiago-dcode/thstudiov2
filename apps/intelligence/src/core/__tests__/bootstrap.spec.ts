import { createServer, type Server } from 'node:http';
import { once } from 'node:events';
import { connect, type AddressInfo } from 'node:net';
import { logBuffer } from '@repo/backend-lib/config/logging';
import { bootstrap } from '../bootstrap.js';
import { TEST_JWT_SECRET } from '../../__tests__/auth-token.js';

const state = vi.hoisted(() => ({
  order: [] as string[],
  redisUrl: 'redis://test' as string | undefined,
  query: vi.fn(),
  initRedis: vi.fn(),
  killClient: vi.fn(),
}));

vi.mock('@repo/common-lib/config', () => ({
  config: () => ({
    app: { env: 'test' },
    redis: { url: state.redisUrl },
    database: {},
  }),
}));
vi.mock('@repo/database', () => ({
  init: async () => void state.order.push('init'),
  getClient: () => ({ query: state.query }),
  killClient: state.killClient,
}));
vi.mock('../../lib/redis.js', () => ({
  initRedis: state.initRedis,
  getRedis: vi.fn(),
  closeRedis: async () => void state.order.push('closeRedis'),
}));

/** Asks the OS for a free port, so the spec never clashes with a running app. */
async function occupyPort(): Promise<{ blocker: Server; port: number }> {
  const blocker = createServer();
  await new Promise<void>((resolve) => blocker.listen(0, resolve));
  return { blocker, port: (blocker.address() as AddressInfo).port };
}
const close = (server: Server) =>
  new Promise((resolve) => server.close(resolve));

describe('bootstrap', () => {
  let handlers: Record<string, (signal: string) => Promise<void>>;
  let port: number;

  beforeEach(async () => {
    const free = await occupyPort();
    await close(free.blocker);
    port = free.port;
    vi.stubEnv('INTELLIGENCE_PORT', String(port));
    vi.stubEnv('JWT_SECRET', TEST_JWT_SECRET);

    handlers = {};
    state.order.length = 0;
    state.redisUrl = 'redis://test';
    state.query.mockImplementation(async () => void state.order.push('query'));
    state.initRedis.mockImplementation(
      async () => void state.order.push('initRedis'),
    );
    state.killClient.mockImplementation(
      async () => void state.order.push('killClient'),
    );
    vi.spyOn(process, 'on').mockImplementation(((
      event: string,
      handler: never,
    ) => {
      handlers[event] = handler;
      return process;
    }) as never);
    vi.spyOn(process, 'exit').mockImplementation(((code: number) => {
      state.order.push(`exit ${code}`);
    }) as never);
    vi.spyOn(logBuffer, 'add').mockImplementation(() => undefined);
    vi.spyOn(logBuffer, 'settle').mockImplementation(
      async () => void state.order.push('settle'),
    );
    vi.spyOn(logBuffer, 'flush');
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  const isListening = () =>
    fetch(`http://localhost:${port}/nope`).then(
      () => true,
      () => false,
    );

  it('connects the database and Redis, then listens; SIGTERM undoes it and exits 0', async () => {
    await bootstrap();

    expect(state.order).toEqual(['init', 'query', 'initRedis']);
    expect(await isListening()).toBe(true);
    expect(handlers.SIGINT).toBe(handlers.SIGTERM);

    state.order.length = 0;
    await Promise.all([
      handlers.SIGTERM!('SIGTERM'),
      handlers.SIGTERM!('SIGTERM'),
    ]);

    expect(state.order).toEqual([
      'killClient',
      'closeRedis',
      'settle',
      'exit 0',
    ]);
    expect(logBuffer.flush).not.toHaveBeenCalled();
    expect(await isListening()).toBe(false);
  });

  it('does not wait on a keep-alive connection once its request is done', async () => {
    let finishQuery = () => {};
    await bootstrap();
    state.query.mockReturnValue(
      new Promise<void>((resolve) => (finishQuery = resolve)),
    );
    const inFlight = fetch(`http://localhost:${port}/health`);
    await vi.waitFor(() => expect(state.query).toHaveBeenCalledTimes(2));

    const startedAt = performance.now();
    const stopped = handlers.SIGTERM!('SIGTERM');
    finishQuery();

    expect((await inFlight).status).toBe(503); // the mocked Redis has no ping
    await stopped;
    expect(performance.now() - startedAt).toBeLessThan(1500);
  });

  it('cuts a connection that never sent a request, without a failed step', async () => {
    await bootstrap();
    const socket = connect(port, 'localhost');
    socket.on('error', () => undefined);
    await once(socket, 'connect');
    vi.mocked(logBuffer.add).mockClear();

    await handlers.SIGTERM!('SIGTERM');

    const levels = vi
      .mocked(logBuffer.add)
      .mock.calls.map(([line]) => line.level);
    expect(levels).toEqual(['info', 'success']);
    socket.destroy();
  });

  it.each([
    '"redis://app:hunter2@localhost:1"',
    'redis//app:hunter2@localhost',
  ])('rejects a malformed REDIS_URL without repeating it: %s', async (url) => {
    state.redisUrl = url;

    const error = await bootstrap().catch((thrown: Error) => thrown);

    expect(String(error)).toContain('REDIS_URL must start with');
    expect(String(error)).not.toContain('hunter2');
    expect(state.order).toEqual([]);
  });

  it('still closes the rest and exits when a shutdown step fails', async () => {
    state.killClient.mockRejectedValue(new Error('stuck'));
    await bootstrap();
    state.order.length = 0;

    await handlers.SIGTERM!('SIGTERM');

    expect(state.order).toEqual(['closeRedis', 'settle', 'exit 0']);
  });

  it('rejects without opening the port when REDIS_URL is missing', async () => {
    state.redisUrl = undefined;

    await expect(bootstrap()).rejects.toThrow('REDIS_URL is required');
    expect(state.order).toEqual([]);
    expect(await isListening()).toBe(false);
  });

  it.each([
    ['unset', undefined],
    ['empty', ''],
    ['blank', '   '],
  ])(
    'AC-8: rejects, before connecting or opening the port, when JWT_SECRET is %s',
    async (_case, secret) => {
      vi.stubEnv('JWT_SECRET', secret);

      await expect(bootstrap()).rejects.toThrow('JWT_SECRET');
      expect(state.order).toEqual([]);
      expect(await isListening()).toBe(false);
    },
  );

  it.each(['query', 'initRedis'] as const)(
    'rejects without opening the port when %s fails',
    async (step) => {
      state[step].mockRejectedValue(new Error('refused'));

      await expect(bootstrap()).rejects.toThrow('refused');
      expect(await isListening()).toBe(false);
    },
  );

  it('rejects when the port is taken', async () => {
    const { blocker, port: taken } = await occupyPort();
    vi.stubEnv('INTELLIGENCE_PORT', String(taken));

    await expect(bootstrap()).rejects.toMatchObject({ code: 'EADDRINUSE' });
    await close(blocker);
  });
});
