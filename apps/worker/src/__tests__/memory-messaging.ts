/**
 * Test helper (not a spec): the in-memory message service behind `@repo/messaging/config/messaging`,
 * so worker specs run their real consumers, handlers and lifecycle lines without BullMQ or Redis.
 *
 *   const messaging = vi.hoisted(() => ({ service: undefined as any }));
 *   vi.mock('@repo/messaging/config/messaging', () => memoryMessagingModule(messaging));
 *   beforeEach(() => { messaging.service = createMemoryMessaging(); });
 */
import { FactoryMessageService, type MessageService } from '@repo/messaging/services/message-service';

export const createMemoryMessaging = (): MessageService => FactoryMessageService.create({ driver: 'memory' });

export const memoryMessagingModule = (holder: { service: MessageService | undefined }) => {
    const service = () => {
        if (!holder.service) throw new Error('memory messaging not created: set holder.service in beforeEach');
        return holder.service;
    };
    return {
        messaging: service,
        jobProducer: () => service().producer,
        jobConsumer: () => service().consumer,
        jobScheduler: () => service().scheduler,
        queueAdmin: () => service().admin,
        queueInspector: () => service().inspector,
        closeMessaging: async () => {
            const current = holder.service;
            if (!current) return;
            await current.consumer.close();
            await current.producer.close();
            await current.scheduler.close();
            await current.admin.close();
            await current.inspector.close();
        },
    };
};

/** The stored job (state, result, attempts) the in-memory adapter keeps. */
export const storedJob = (service: MessageService, queue: string, id: string) =>
    (service.producer as unknown as { store: { getJob(q: string, i: string): any } }).store.getJob(queue, id);

/** Polls until `check` is truthy. */
export async function eventually<T>(check: () => T, timeoutMs = 2_000): Promise<T> {
    const start = Date.now();
    for (;;) {
        const value = check();
        if (value) return value;
        if (Date.now() - start > timeoutMs) throw new Error('timed out');
        await new Promise((resolve) => setTimeout(resolve, 5));
    }
}
