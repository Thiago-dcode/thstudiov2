import { getConfigValue } from '@repo/common-lib/config/utils';
import {
    FactoryMessageService,
    type JobConsumer,
    type JobProducer,
    type JobScheduler,
    type MessageService,
    type MessageServiceConfig,
    type MessageServiceDriverType,
    type QueueAdmin,
    type QueueInspector,
} from '../services/message-service';

/**
 * The composition root of messaging: the one place that picks the adapter, and the only non-test
 * caller of `FactoryMessageService.create`. It knows no queue; each domain declares its own with
 * `defineQueue` (`@repo/messaging/services/message-service`).
 *
 * A new adapter: implement the five ports under `services/message-service/adapters/<name>/`, add it
 * to `FactoryMessageService` and to `messagingConfig` below, run the conformance suite against it,
 * then switch this line (see `services/message-service/README.md`).
 */
export const messagingDriver: MessageServiceDriverType = 'bullmq';

/** The adapter's config. Read when the singleton is first built, never at import. */
function messagingConfig(): MessageServiceConfig {
    // Widened so every case stays reachable to the compiler, not only the one selected above.
    const driver = messagingDriver as MessageServiceDriverType;
    switch (driver) {
        case 'bullmq': {
            const url = getConfigValue('redis').url;
            if (!url) throw new Error('REDIS_URL is not set; the bullmq messaging driver needs it');
            return { driver: 'bullmq', connection: { url } };
        }
        case 'memory':
            // Single process, nothing persisted: tests and local experiments only.
            return { driver: 'memory' };
        default: {
            const unknownDriver: never = driver;
            throw new Error(`Messaging driver not configured: ${String(unknownDriver)}`);
        }
    }
}

/**
 * Kept on `globalThis` under a `Symbol.for` key: bundlers (Turbopack) can load several copies of
 * this module in one process, and they must share one set of connections.
 */
// The key string predates @repo/messaging and stays as it is: it is the registry contract.
const MESSAGING_KEY = Symbol.for('@repo/backend-lib/messaging');
type MessagingHolder = typeof globalThis & { [MESSAGING_KEY]?: MessageService };
const holder = globalThis as MessagingHolder;

/**
 * The process-wide message service, built on first call (lazy: importing this module opens no
 * connection and reads no env, so the web server can import it safely).
 */
export function messaging(): MessageService {
    let service = holder[MESSAGING_KEY];
    if (!service) {
        service = FactoryMessageService.create(messagingConfig());
        holder[MESSAGING_KEY] = service;
    }
    return service;
}

export const jobProducer = (): JobProducer => messaging().producer;
export const jobConsumer = (): JobConsumer => messaging().consumer;
export const jobScheduler = (): JobScheduler => messaging().scheduler;
export const queueAdmin = (): QueueAdmin => messaging().admin;
export const queueInspector = (): QueueInspector => messaging().inspector;

/**
 * Graceful shutdown: consumers first (running jobs finish), then the producer, the scheduler, the
 * admin and the inspector. Every port is closed even when an earlier one throws; the first error is
 * rethrown after all five. Safe to call twice; a no-op when nothing was built.
 */
export async function closeMessaging(): Promise<void> {
    const service = holder[MESSAGING_KEY];
    if (!service) return;
    delete holder[MESSAGING_KEY];
    const errors: unknown[] = [];
    for (const port of [service.consumer, service.producer, service.scheduler, service.admin, service.inspector]) {
        try {
            await port.close();
        } catch (error) {
            errors.push(error);
        }
    }
    if (errors.length > 0) throw errors[0];
}
