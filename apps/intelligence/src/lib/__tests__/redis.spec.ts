import {
  createServer,
  type AddressInfo,
  type Server,
  type Socket,
} from 'node:net';
import { logBuffer } from '@repo/backend-lib/config/logging';
import { closeRedis, getRedis, initRedis } from '../redis.js';

/** A TCP server in Redis's place; `answer` gets each raw command and may reply. */
async function fakeRedis(answer: (socket: Socket, command: string) => void) {
  const sockets = new Set<Socket>();
  const server: Server = createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => undefined);
    socket.on('data', (data) => {
      // The client may send several commands in one chunk; each needs its own reply.
      const commands = data.toString().split(/(?=\*\d+\r\n)/);
      commands.forEach((command) => answer(socket, command));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `redis://127.0.0.1:${port}`,
    sockets,
    stop: async () => {
      sockets.forEach((socket) => socket.destroy());
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

describe('redis client', () => {
  beforeEach(() => {
    vi.spyOn(logBuffer, 'add').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('is not available before initRedis, nor after closeRedis', async () => {
    const redis = await fakeRedis((socket, command) => {
      socket.write(
        /info/i.test(command) ? '$15\r\nredis_version:7\r\n' : '+OK\r\n',
      );
    });
    expect(() => getRedis()).toThrow('Redis is not initialized');

    const client = await initRedis(redis.url);
    expect(getRedis()).toBe(client);

    await closeRedis();
    expect(() => getRedis()).toThrow('Redis is not initialized');
    await redis.stop();
  });

  it('rejects when Redis refuses the connection, and keeps no client', async () => {
    const gone = await fakeRedis(() => undefined);
    await gone.stop();

    await expect(initRedis(gone.url)).rejects.toThrow();
    expect(() => getRedis()).toThrow('Redis is not initialized');
  });

  it('gives up on a Redis that accepts the connection but never answers', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const silent = await fakeRedis(() => undefined);

    const connecting = expect(initRedis(silent.url)).rejects.toThrow(
      'timed out',
    );
    while (silent.sockets.size === 0)
      await new Promise((resolve) => setImmediate(resolve));
    await vi.advanceTimersByTimeAsync(10_100);

    await connecting;
    expect(() => getRedis()).toThrow('Redis is not initialized');
    vi.useRealTimers();
    await silent.stop();
  });
});
