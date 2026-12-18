import type { JobMap, QueueDefinition } from './ports';

/**
 * Declares a queue and its jobs, once, in the domain that owns it:
 *
 * ```ts
 * export type MailJobs = { 'send-welcome': { userId: string }; 'send-reset': { userId: string; token: string } };
 * export const mailQueue = defineQueue<MailJobs>('mail');
 *
 * await jobProducer().enqueue(mailQueue, 'send-welcome', { userId });          // api
 * jobConsumer().consume(mailQueue, { 'send-welcome': …, 'send-reset': … });     // worker
 * ```
 */
export function defineQueue<J extends JobMap>(name: string): QueueDefinition<J> {
    // `:` is the Redis key separator: BullMQ refuses it in queue names.
    if (!name || name.includes(':')) throw new Error(`Invalid queue name "${name}"`);
    return Object.freeze({ name });
}
