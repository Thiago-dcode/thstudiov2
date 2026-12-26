const state = vi.hoisted(() => ({ redisUrl: 'redis://stub' as string | undefined, configReads: 0 }));

vi.mock('@repo/common-lib/config/utils', () => ({
    getConfigValue: (key: string) => {
        state.configReads++;
        if (key !== 'redis') throw new Error(`unexpected config key ${key}`);
        return { url: state.redisUrl };
    },
}));

// No Redis: the BullMQ classes are stubs.
vi.mock('bullmq', () => ({
    UnrecoverableError: class extends Error {},
    Queue: vi.fn().mockImplementation(function (name: string) {
        return { name, add: vi.fn(), addBulk: vi.fn(), close: vi.fn(async () => undefined), on: vi.fn() };
    }),
    Worker: vi.fn().mockImplementation(function () {
        return { on: vi.fn(), close: vi.fn(async () => undefined), cancelAllJobs: vi.fn() };
    }),
}));

import { closeMessaging, jobConsumer, jobProducer, jobScheduler, messaging, messagingDriver, queueAdmin, queueInspector } from '../messaging';
import { BullMqConsumer } from '../../services/message-service/adapters/bullmq/consumer';
import { BullMqProducer } from '../../services/message-service/adapters/bullmq/producer';
import { BullMqScheduler } from '../../services/message-service/adapters/bullmq/scheduler';
import { BullMqQueueAdmin } from '../../services/message-service/adapters/bullmq/admin';
import { BullMqQueueInspector } from '../../services/message-service/adapters/bullmq/inspector';

const MESSAGING_KEY = Symbol.for('@repo/backend-lib/messaging');

afterEach(async () => {
    await closeMessaging();
    state.redisUrl = 'redis://stub';
});

describe('config/messaging', () => {
    it('reads no config and builds nothing at import', () => {
        expect(state.configReads).toBe(0);
        expect((globalThis as Record<symbol, unknown>)[MESSAGING_KEY]).toBeUndefined();
    });

    it('builds the bullmq adapter once and shares it on globalThis', () => {
        expect(messagingDriver).toBe('bullmq');
        const first = messaging();
        expect(first.producer).toBeInstanceOf(BullMqProducer);
        expect(first.consumer).toBeInstanceOf(BullMqConsumer);
        expect(first.scheduler).toBeInstanceOf(BullMqScheduler);
        expect(first.admin).toBeInstanceOf(BullMqQueueAdmin);
        expect(first.inspector).toBeInstanceOf(BullMqQueueInspector);
        expect(messaging()).toBe(first);
        expect(jobProducer()).toBe(first.producer);
        expect(jobConsumer()).toBe(first.consumer);
        expect(jobScheduler()).toBe(first.scheduler);
        expect(queueAdmin()).toBe(first.admin);
        expect(queueInspector()).toBe(first.inspector);
        expect((globalThis as Record<symbol, unknown>)[MESSAGING_KEY]).toBe(first);
    });

    it('fails clearly without REDIS_URL', () => {
        state.redisUrl = undefined;
        expect(() => messaging()).toThrow('REDIS_URL');
    });

    it('AC-40: closeMessaging closes consumer, producer, scheduler, admin, inspector in that order, resets the singleton and is safe to call twice', async () => {
        const first = messaging();
        const closes = [
            vi.spyOn(first.consumer, 'close'),
            vi.spyOn(first.producer, 'close'),
            vi.spyOn(first.scheduler, 'close'),
            vi.spyOn(first.admin, 'close'),
            vi.spyOn(first.inspector, 'close'),
        ];

        await closeMessaging();
        await closeMessaging();

        for (const close of closes) expect(close).toHaveBeenCalledTimes(1);
        const order = closes.map((close) => close.mock.invocationCallOrder[0]!);
        expect([...order].sort((a, b) => a - b)).toEqual(order);
        expect(messaging()).not.toBe(first);
    });

    it('AC-40 (fix round 1): when consumer.close() throws, producer, scheduler, admin and inspector still close in order and the first error is rethrown', async () => {
        const first = messaging();
        const order: string[] = [];
        const consumerError = new Error('consumer close failed');
        const schedulerError = new Error('scheduler close failed');
        vi.spyOn(first.consumer, 'close').mockImplementation(async () => {
            order.push('consumer');
            throw consumerError;
        });
        vi.spyOn(first.producer, 'close').mockImplementation(async () => void order.push('producer'));
        vi.spyOn(first.scheduler, 'close').mockImplementation(async () => {
            order.push('scheduler');
            throw schedulerError;
        });
        vi.spyOn(first.admin, 'close').mockImplementation(async () => void order.push('admin'));
        vi.spyOn(first.inspector, 'close').mockImplementation(async () => void order.push('inspector'));

        await expect(closeMessaging()).rejects.toBe(consumerError);

        expect(order).toEqual(['consumer', 'producer', 'scheduler', 'admin', 'inspector']);
        // The singleton is gone: a second close is a no-op, and the next call builds a fresh service.
        await expect(closeMessaging()).resolves.toBeUndefined();
        expect(messaging()).not.toBe(first);
    });

    it('AC-40 (fix round 1): a failure in a later port only (admin) is still rethrown after every port closed', async () => {
        const first = messaging();
        const adminError = new Error('admin close failed');
        const closes = [
            vi.spyOn(first.consumer, 'close').mockResolvedValue(undefined),
            vi.spyOn(first.producer, 'close').mockResolvedValue(undefined),
            vi.spyOn(first.scheduler, 'close').mockResolvedValue(undefined),
            vi.spyOn(first.admin, 'close').mockRejectedValue(adminError),
            vi.spyOn(first.inspector, 'close').mockResolvedValue(undefined),
        ];

        await expect(closeMessaging()).rejects.toBe(adminError);
        for (const close of closes) expect(close).toHaveBeenCalledTimes(1);
    });

    it('AC-40: closeMessaging is a no-op when nothing was built', async () => {
        state.configReads = 0;
        await expect(closeMessaging()).resolves.toBeUndefined();
        expect(state.configReads).toBe(0);
    });
});
