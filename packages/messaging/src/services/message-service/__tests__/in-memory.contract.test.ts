/**
 * Amendment 1 (AC-58, AC-59, AC-60): the in-memory adapter passes the whole conformance suite.
 * Always runs, CI included.
 */
import { FactoryMessageService } from '../factory-message.service';
import type { InMemoryProducer } from '../adapters/in-memory/producer';
import type { ContractHarness } from './contract/message-service.contract';
import { describeMessageServiceContract } from './contract/message-service.contract';

describeMessageServiceContract('in-memory', async (): Promise<ContractHarness> => {
    const service = FactoryMessageService.create({ driver: 'memory' });
    const { store } = service.producer as InMemoryProducer;
    return {
        service,
        probe: {
            jobState: async (queue, id) => store.getJob(queue, id)?.state ?? 'missing',
            jobResult: async (queue, id) => store.getJob(queue, id)?.returnvalue,
            attemptsMade: async (queue, id) => store.getJob(queue, id)?.attemptsMade ?? 0,
            globalConcurrency: async (queue) => store.getGlobalConcurrency(queue),
            schedules: async (queue) => [...store.schedules(queue)].map(([id, schedule]) => ({ id, repeat: schedule.repeat })),
            breakConnection: async () => {
                store.broken = true;
            },
        },
        cleanup: async () => {
            await service.consumer.close();
            await service.producer.close();
            await service.scheduler.close();
            await service.admin.close();
            await service.inspector.close();
        },
    };
});

describe('in-memory adapter specifics (AC-59)', () => {
    const queue = { name: 'mem-specifics' } as never;

    it('enforces global concurrency as min(local, global)', async () => {
        const service = FactoryMessageService.create({ driver: 'memory' });
        await service.admin.setGlobalConcurrency(queue, 1);
        let running = 0;
        let peak = 0;
        const work = async () => {
            peak = Math.max(peak, ++running);
            await new Promise((resolve) => setTimeout(resolve, 30));
            running--;
        };
        service.consumer.consume(queue, { work } as never, { concurrency: 4 });
        for (let n = 0; n < 4; n++) await service.producer.enqueue(queue, 'work' as never, {} as never);
        await new Promise((resolve) => setTimeout(resolve, 250));
        expect(peak).toBe(1);
        await service.consumer.close();
    });

    it('orders waiting jobs by priority, then FIFO', async () => {
        const service = FactoryMessageService.create({ driver: 'memory' });
        const seen: number[] = [];
        const handle = service.consumer.consume(queue, { work: async (job: { payload: { n: number } }) => void seen.push(job.payload.n) } as never, { autoStart: false });
        await service.producer.enqueue(queue, 'work' as never, { n: 1 } as never, { priority: 5 });
        await service.producer.enqueue(queue, 'work' as never, { n: 2 } as never, { priority: 1 });
        await service.producer.enqueue(queue, 'work' as never, { n: 3 } as never, { priority: 1 });
        await handle.resume();
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(seen).toEqual([2, 3, 1]);
        await service.consumer.close();
    });

    it('waits delayMs × 2^(attempt-1) between exponential retries', async () => {
        vi.useFakeTimers();
        try {
            const service = FactoryMessageService.create({ driver: 'memory' });
            const at: number[] = [];
            service.consumer.consume(queue, { work: async () => { at.push(Date.now()); throw new Error('x'); } } as never);
            const start = Date.now();
            await service.producer.enqueue(queue, 'work' as never, {} as never, { attempts: 3, backoff: { type: 'exponential', delayMs: 100 } });
            await vi.advanceTimersByTimeAsync(1_000);
            expect(at.map((t) => t - start)).toEqual([0, 100, 300]);
            await service.consumer.close();
        } finally {
            vi.useRealTimers();
        }
    });
});
