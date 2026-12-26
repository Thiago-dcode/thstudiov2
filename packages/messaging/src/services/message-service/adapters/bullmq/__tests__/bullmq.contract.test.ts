/**
 * Amendment 1 (AC-58, AC-60): the BullMQ adapter against a REAL Redis runs the conformance suite.
 *
 * Gated on `MESSAGE_SERVICE_CONTRACT_REDIS_URL`: CI has no Redis service, and running the suite
 * against a mocked `bullmq` would only test the mock (the mocked-driver unit tests next to this
 * file cover the exact option mapping). Each run uses its own key prefix and obliterates its queues.
 *
 *   MESSAGE_SERVICE_CONTRACT_REDIS_URL=redis://localhost:6379 pnpm --filter @repo/messaging test -- bullmq.contract
 *
 * The adapter reaches Redis through a local TCP proxy owned by the harness, so `breakConnection`
 * can take Redis away for real (C13): it stops the proxy and destroys every socket, which leaves
 * the adapter's own ioredis clients reconnecting to a closed port, exactly as when Redis dies.
 * `cleanup` brings the proxy back on the same port first, so the ports can close cleanly. The
 * probe queues and the key cleanup talk to Redis directly.
 */
import net from 'node:net';
import { Queue } from 'bullmq';
import Redis from 'ioredis';
import { FactoryMessageService } from '../../../factory-message.service';
import type { ContractHarness, ContractJobState } from '../../../__tests__/contract/message-service.contract';
import { describeMessageServiceContract } from '../../../__tests__/contract/message-service.contract';

const url = process.env.MESSAGE_SERVICE_CONTRACT_REDIS_URL;

const toState = (state: string): ContractJobState => {
    switch (state) {
        case 'waiting':
        case 'prioritized':
        case 'waiting-children':
            return 'waiting';
        case 'delayed':
        case 'active':
        case 'completed':
        case 'failed':
            return state;
        default:
            return 'missing';
    }
};

/** A TCP proxy to Redis that the harness can kill (and bring back on the same port). */
async function startRedisProxy(target: URL) {
    const sockets = new Set<net.Socket>();
    let server: net.Server | undefined;
    let port = 0;
    const listen = () =>
        new Promise<void>((resolve, reject) => {
            const next = net.createServer((client) => {
                const upstream = net.connect(Number(target.port || 6379), target.hostname);
                for (const socket of [client, upstream]) {
                    sockets.add(socket);
                    socket.on('close', () => sockets.delete(socket));
                    socket.on('error', () => undefined);
                }
                client.on('close', () => upstream.destroy());
                upstream.on('close', () => client.destroy());
                client.pipe(upstream);
                upstream.pipe(client);
            });
            next.once('error', reject);
            next.listen(port, '127.0.0.1', () => {
                port = (next.address() as net.AddressInfo).port;
                server = next;
                resolve();
            });
        });
    await listen();
    let broken = false;
    return {
        url: () => {
            const proxied = new URL(target.toString());
            proxied.hostname = '127.0.0.1';
            proxied.port = String(port);
            return proxied.toString();
        },
        /** Stops accepting and drops every open connection; waits until they are all closed. */
        kill: async () => {
            broken = true;
            const closing = new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
            const open = [...sockets].map((socket) => new Promise<void>((resolve) => {
                socket.once('close', () => resolve());
                socket.destroy();
            }));
            await Promise.all([closing, ...open]);
            // Let the clients see the close event and leave the 'ready' state.
            await new Promise((resolve) => setTimeout(resolve, 100));
        },
        /** Listens again on the same port, so clients that kept reconnecting come back. */
        revive: async () => {
            if (!broken) return;
            broken = false;
            await listen();
        },
        stop: async () => {
            for (const socket of sockets) socket.destroy();
            await new Promise<void>((resolve) => (server && server.listening ? server.close(() => resolve()) : resolve()));
        },
    };
}

describe.skipIf(!url)('BullMQ adapter on real Redis', () => {
    let run = 0;
    describeMessageServiceContract('bullmq', async (): Promise<ContractHarness> => {
        const prefix = `contract-${process.pid}-${Date.now().toString(36)}-${++run}`;
        const connection = { url: url! };
        const proxy = await startRedisProxy(new URL(url!));
        const service = FactoryMessageService.create({ driver: 'bullmq', connection: { url: proxy.url() }, prefix });
        const handles = new Map<string, Queue>();
        const queue = (name: string) => {
            let handle = handles.get(name);
            if (!handle) {
                handle = new Queue(name, { connection, prefix });
                handle.on('error', () => undefined);
                handles.set(name, handle);
            }
            return handle;
        };
        return {
            service,
            probe: {
                jobState: async (name, id) => toState(await queue(name).getJobState(id)),
                jobResult: async (name, id) => (await queue(name).getJob(id))?.returnvalue,
                attemptsMade: async (name, id) => (await queue(name).getJob(id))?.attemptsMade ?? 0,
                globalConcurrency: async (name) => (await queue(name).getGlobalConcurrency()) ?? undefined,
                schedules: async (name) =>
                    (await queue(name).getJobSchedulers()).map((scheduler) => ({
                        id: scheduler.key,
                        repeat: scheduler.pattern
                            ? { cron: scheduler.pattern, ...(scheduler.tz ? { tz: scheduler.tz } : {}) }
                            : { everyMs: Number(scheduler.every) },
                    })),
                breakConnection: () => proxy.kill(),
                restoreConnection: () => proxy.revive(),
            },
            cleanup: async () => {
                await proxy.revive();
                await service.consumer.close();
                await service.producer.close();
                await service.scheduler.close();
                await service.admin.close();
            await service.inspector.close();
                for (const handle of handles.values()) await handle.close();
                await proxy.stop();
                // Every key of this run, probed queues or not: the prefix is unique to it.
                const redis = new Redis(url!, { maxRetriesPerRequest: 1 });
                try {
                    let cursor = '0';
                    do {
                        const [next, keys] = await redis.scan(cursor, 'MATCH', `${prefix}:*`, 'COUNT', 500);
                        cursor = next;
                        if (keys.length) await redis.del(...keys);
                    } while (cursor !== '0');
                } finally {
                    redis.disconnect();
                }
            },
        };
    });
});
