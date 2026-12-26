import { BullMqConsumer } from './adapters/bullmq/consumer';
import { BullMqProducer } from './adapters/bullmq/producer';
import { BullMqQueueAdmin } from './adapters/bullmq/admin';
import { BullMqQueueInspector } from './adapters/bullmq/inspector';
import { BullMqScheduler } from './adapters/bullmq/scheduler';
import type { BullMqMessageConfig } from './adapters/bullmq/config';
import { InMemoryConsumer } from './adapters/in-memory/consumer';
import { InMemoryProducer } from './adapters/in-memory/producer';
import { InMemoryQueueAdmin } from './adapters/in-memory/admin';
import { InMemoryQueueInspector } from './adapters/in-memory/inspector';
import { InMemoryScheduler } from './adapters/in-memory/scheduler';
import { InMemoryStore } from './adapters/in-memory/store';
import type { InMemoryMessageConfig } from './adapters/in-memory/config';
import type { MessageService } from './ports';

/** Every adapter's config; `driver` picks the adapter. */
export type MessageServiceConfig = BullMqMessageConfig | InMemoryMessageConfig;

/**
 * The only place that constructs adapter classes. Apps depend on the ports (`JobProducer`,
 * `JobConsumer`, `JobScheduler`, `QueueAdmin`, `QueueInspector`) and their own `defineQueue` handles, never on a driver;
 * `config/messaging.ts` is the only caller.
 */
export class FactoryMessageService {
    public static create(config: MessageServiceConfig): MessageService {
        switch (config.driver) {
            case 'bullmq': {
                const { driver: _driver, ...bullMqConfig } = config;
                return {
                    producer: new BullMqProducer(bullMqConfig),
                    consumer: new BullMqConsumer(bullMqConfig),
                    scheduler: new BullMqScheduler(bullMqConfig),
                    admin: new BullMqQueueAdmin(bullMqConfig),
                    inspector: new BullMqQueueInspector(bullMqConfig),
                };
            }
            case 'memory': {
                // One store per service: its five ports see the same queues.
                const store = new InMemoryStore();
                return {
                    producer: new InMemoryProducer(store, config.defaultEnqueueOptions),
                    consumer: new InMemoryConsumer(store),
                    scheduler: new InMemoryScheduler(store),
                    admin: new InMemoryQueueAdmin(store),
                    inspector: new InMemoryQueueInspector(store),
                };
            }
            default: {
                const unknownDriver: never = config;
                throw new Error(`Message service driver not implemented: ${String((unknownDriver as { driver?: unknown }).driver)}`);
            }
        }
    }
}
