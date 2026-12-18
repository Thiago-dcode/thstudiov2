/**
 * Plan AC-57: the one new line. A consumer's driver `error` event writes "Queue consumer error" on
 * channel `queue`, level `error` (not critical), operation `job`, with `queue`, `error_name` and an
 * `error_message` of at most 300 characters. It never crashes the process (a listener exists).
 * BullMQ is stubbed; the real Worker emits the same event when Redis drops.
 */
const state = vi.hoisted(() => ({ workers: [] as { listeners: Record<string, (...args: any[]) => void> }[] }));

vi.mock('bullmq', async () => {
    const actual = await vi.importActual<typeof import('bullmq')>('bullmq');
    return {
        DelayedError: actual.DelayedError,
        UnrecoverableError: actual.UnrecoverableError,
        Queue: vi.fn().mockImplementation(function () {
            return { on: vi.fn(), close: vi.fn(async () => undefined) };
        }),
        Worker: vi.fn().mockImplementation(function () {
            const listeners: Record<string, (...args: any[]) => void> = {};
            const worker = {
                listeners,
                on: vi.fn((event: string, fn: (...args: any[]) => void) => void (listeners[event] = fn)),
                close: vi.fn(async () => undefined),
                cancelAllJobs: vi.fn(),
                isRunning: vi.fn(() => true),
            };
            state.workers.push(worker);
            return worker;
        }),
    };
});

import { logBuffer, type LogEntry } from '../../../../../config/logging';
import { defineQueue } from '../../../define-queue';
import { FactoryMessageService } from '../../../factory-message.service';

const queue = defineQueue<{ work: { n: number } }>('media');

let added: LogEntry[];
beforeEach(() => {
    state.workers.length = 0;
    added = [];
    vi.spyOn(logBuffer, 'add').mockImplementation((_ctx, entry) => void added.push(entry));
});
afterEach(() => vi.restoreAllMocks());

describe('AC-57: Queue consumer error', () => {
    it('AC-57: a driver error writes one error line on queue/job with queue, error_name and a 300-char error_message', () => {
        const { consumer } = FactoryMessageService.create({ driver: 'bullmq', connection: { url: 'redis://stub' } });
        consumer.consume(queue, { work: async () => undefined });
        const onError = state.workers[0]!.listeners.error;
        expect(onError).toBeTypeOf('function');

        const long = 'x'.repeat(1_000);
        expect(() => onError!(Object.assign(new Error(long), { name: 'ReplyError' }))).not.toThrow();

        const lines = added.filter((e) => e.message === 'Queue consumer error');
        expect(lines).toHaveLength(1);
        const [line] = lines;
        expect(String(line.level).toLowerCase()).toBe('error');
        expect(line.channel).toBe('queue');
        expect(line.operation).toBe('job');
        expect(line.extraInfo).toMatchObject({ queue: 'media', error_name: 'ReplyError' });
        const message = (line.extraInfo as Record<string, string>).error_message;
        expect(message.length).toBeLessThanOrEqual(300);
        expect(message).toBe('x'.repeat(300));
    });

    it('AC-57: every consumer gets its own listener (one per queue)', () => {
        const { consumer } = FactoryMessageService.create({ driver: 'bullmq', connection: { url: 'redis://stub' } });
        consumer.consume(defineQueue<{ a: object }>('backup'), { a: async () => undefined });
        consumer.consume(defineQueue<{ b: object }>('log'), { b: async () => undefined });
        state.workers.forEach((worker, i) => worker.listeners.error!(new Error(`down-${i}`)));
        expect(added.filter((e) => e.message === 'Queue consumer error').map((e) => (e.extraInfo as any).queue)).toEqual(['backup', 'log']);
    });
});
