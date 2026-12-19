import type { ConnectionOptions } from 'bullmq';
import type { EnqueueOptions } from '../../ports';

/** BullMQ driver config. `connection` is BullMQ's (ioredis options or an ioredis instance). */
export type BullMqMessageConfig = {
    driver: 'bullmq';
    connection: ConnectionOptions;
    /** Redis key prefix. BullMQ's default is `bull`. */
    prefix?: string;
    /** Applied to every enqueue; the call's own options win. */
    defaultEnqueueOptions?: Omit<EnqueueOptions, 'trace' | 'jobId' | 'deduplicationId' | 'deduplication'>;
};

/** What the BullMQ classes need: the config without its discriminant. */
export type BullMqConnectionConfig = Omit<BullMqMessageConfig, 'driver'>;

/** The `Queue`/`Worker` connection options of a config: the connection, and the prefix when set. */
export const bullMqConnectionOptions = (config: Pick<BullMqMessageConfig, 'connection' | 'prefix'>) => ({
    connection: config.connection,
    ...(config.prefix !== undefined ? { prefix: config.prefix } : {}),
});
