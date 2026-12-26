import { Global, Module } from '@nestjs/common';
import { jobConsumer, jobProducer, queueInspector } from '@repo/messaging/config/messaging';
import { ConsumerRegistry } from './consumer-registry';
import { JOB_CONSUMER, JOB_PRODUCER, QUEUE_INSPECTOR } from './messaging.tokens';

/**
 * Provides the message-service ports. This file (and `main.ts`, for shutdown) is the only place in
 * `apps/api` that imports `@repo/messaging/config/messaging`: switching the driver is a change to
 * that config alone, never here.
 */
@Global()
@Module({
  providers: [
    { provide: JOB_CONSUMER, useFactory: () => jobConsumer() },
    { provide: JOB_PRODUCER, useFactory: () => jobProducer() },
    { provide: QUEUE_INSPECTOR, useFactory: () => queueInspector() },
    ConsumerRegistry,
  ],
  exports: [JOB_CONSUMER, JOB_PRODUCER, QUEUE_INSPECTOR, ConsumerRegistry],
})
export class MessagingModule {}
