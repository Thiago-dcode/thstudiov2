import { jobConsumer } from '@repo/backend-lib/config/messaging';
import type { MessageConsumers } from '../core/bootstrap/bootstrap';
import { workerConsumerOptions } from '../core/queue/consumer-options';
import { backupHandlers, logHandlers, mediaHandlers, thumbnailHandlers } from './job-registry';
import { backupQueue, logQueue, mediaQueue, mediaThumbnailQueue, mediaVideoQueue } from './queues';

/**
 * Every queue this worker consumes, all through the message service, in start order. `bootstrap`
 * clears their global limits, starts them, probes them for health and closes them on shutdown.
 *
 * `unknownJobs: 'retry'` keeps what the former raw BullMQ workers did with a job name they do not
 * know (a plain error, retried per `attempts`); the thumbnail queue always failed such jobs at once.
 */
export const messageConsumers: MessageConsumers = {
    queues: [mediaQueue, mediaVideoQueue, backupQueue, logQueue, mediaThumbnailQueue],
    start: () => {
        const consumer = jobConsumer();
        return [
            consumer.consume(mediaQueue, mediaHandlers, { ...workerConsumerOptions(mediaQueue.name), unknownJobs: 'retry' }),
            consumer.consume(mediaVideoQueue, mediaHandlers, { ...workerConsumerOptions(mediaVideoQueue.name), unknownJobs: 'retry' }),
            consumer.consume(backupQueue, backupHandlers, { ...workerConsumerOptions(backupQueue.name), unknownJobs: 'retry' }),
            consumer.consume(logQueue, logHandlers, { ...workerConsumerOptions(logQueue.name), unknownJobs: 'retry' }),
            consumer.consume(mediaThumbnailQueue, thumbnailHandlers, workerConsumerOptions(mediaThumbnailQueue.name)),
        ];
    },
};
