---
name: api-queue-processor
description: >-
  Add a queue, job, JobDispatcher method, and a consumer on the message service
  (api `QueueConsumer` or worker handler). Use when the user asked for a
  processor, a job, async side effects, retries, or deferred persistence — not
  because a module or HTTP endpoint exists.
---

# API Recipe: Queue + Consumer (message service)

Use when the user asked for a processor, a job, or async side effects (email, retries, deferred persistence). Do **not** add a queue because a module or HTTP endpoint exists.

Ports and adapters: code depends on the ports (`@repo/messaging/services/message-service`, `@repo/messaging/config/messaging`, `@repo/messaging/queues`), never on `bullmq`, `@nestjs/bullmq`, `ioredis` or an adapter path. BullMQ is one adapter under `packages/messaging/src/services/message-service/adapters/bullmq/`; an in-memory adapter backs tests. The driver is chosen in exactly one place, `packages/messaging/src/config/messaging.ts`. `apps/api/src/common/messaging/__tests__/no-bullmq-imports.spec.ts` fails the build if api code names a driver.

Canonical references:

- `packages/messaging/src/queues.ts` (queue handles and job maps)
- `packages/messaging/src/job-dispatcher.ts` (producer helpers)
- `apps/api/src/common/messaging/queue-consumer.ts` (api consumer base class)
- `apps/api/src/v1/modules/wait-list/wait-list.processor.ts` (a consumer with several jobs)
- `apps/api/src/v1/modules/edge-cache/edge-cache.processor.ts` (concurrency option, `DeferJobError`)
- `packages/common-lib/src/constants/queues.ts`

Flow: **service enqueues through `JobDispatcher` (or the injected `JOB_PRODUCER`) -> a consumer handles the job**. Never open a queue or call `queue.add()`: there is no queue object in api code.

**Two paths, by who consumes the job:**

- **The worker consumes it** (media, backups, logs, anything heavy): see "Worker job" below.
- **An api module consumes it**: see "Api consumer" below.

## Contract (both paths)

1. Constants in `packages/common-lib/src/constants/queues.ts`: `export const <ENTITY>_QUEUE = '<kebab-entity>' as const;` and `export const JOB_<ACTION> = '<kebab-action>' as const;` (reuse the existing queue when the module has one). Queue names, job names, payload shapes and job ids are the wire format shared by replicas: never rename them casually.
2. Declare the queue once with its job map: `export const xQueue = defineQueue<XJobs>(X_QUEUE)` in `packages/messaging/src/queues.ts` (worker-only queues: `apps/worker/src/jobs/queues.ts`). Job names and payloads are type-checked from the handle; a name can not be paired with another job's payload.
3. Payload type in `packages/common-lib/src/types/<entity>.ts` only if the consumer needs fields the public HTTP DTO does not have (wait-list: `CreateWaitListJobInput` adds `language`).

## Producer (both paths)

Add a static method on `JobDispatcher` (`packages/messaging/src/job-dispatcher.ts`) taking a trailing `log: LogTraceCarrier` and calling `enqueueJob(...)` / `jobProducer().enqueue(...)` with it, so the job carries the caller's trace id and context. Callers pass `this.requestService.traceCarrier()` (`apiTraceCarrier()` outside DI). Default options unless the file documents a special case:

```ts
{
  jobId: `<entity>-${uniqueKey}`,
  priority: 10,
  removeOnComplete: true,
  attempts: 3,
  backoff: { type: 'exponential', delayMs: 1000 },
}
```

Code that injects the producer itself (`@Inject(JOB_PRODUCER) producer: JobProducer`, token in `src/common/messaging/messaging.tokens.ts`) uses `producer.enqueue(xQueue, JOB_X, payload, options)`. Set `removeOnFail` explicitly where failed jobs should stay for inspection (the stuck-jobs check reads them): the producer has no hidden default.

`jobId` rules:

- **Deterministic (no timestamp)**: one pending job per key; a duplicate id is dropped. Wait-list create: `wait-list-create-${email}`. SEO: `single-entity-metadata-${entity}-${id}`. Also set `removeOnFail: true` so a failed job does not block a later enqueue.
- **Unique (include `Date.now()` and a random part)**: every enqueue runs (metrics, LLM usage).
- Batch / fire-and-forget may omit `jobId` (wait-list invite batch).

If the service uses a deterministic `jobId`, treat "job already exists" as success (`WaitListService.create`).

## Api consumer

Extend `QueueConsumer<XJobs>` (`src/common/messaging/queue-consumer`), set `readonly queue = xQueue`, and give an exhaustive `JobHandlers` map. A missing job name is a type error. The class starts itself on application bootstrap and registers its handle in `ConsumerRegistry` (health and the watchdog read it); it closes on destroy.

```ts
@Injectable()
export class WaitListProcessor extends QueueConsumer<WaitListJobs> {
  readonly queue = waitListQueue;

  readonly handlers: JobHandlers<WaitListJobs> = {
    [JOB_CREATE_WAIT_LIST_ENTRY]: (job) => this.createWaitListEntry(job.payload),
    [JOB_INVITE_WAIT_LIST_BATCH]: (job) => this.inviteBatch(job.payload),
  };
}
```

- Handlers receive a `MessageJob` (`payload`, `attempt`, `maxAttempts`, `isFinalAttempt`, `traceId`, `enqueuedAt`, `signal`) and return the result. Throw to retry. `UnrecoverableJobError` skips the remaining retries; `DeferJobError(delayMs)` runs the job again later without spending an attempt (rate limits).
- Options: `override readonly options: ConsumerOptions = { concurrency: 1 }` (default concurrency is the adapter's). No `@Processor`, no `WorkerHost`, no `GlobalProcessor`, no `BullModule.registerQueue`, no `@InjectQueue`.
- Unknown job names retry (the adapter's `unknownJobs: 'retry'`), as before: a replica on an older release must not fail a job a newer one added.
- Module wiring: only `providers: [<Entity>Processor]`. `MessagingModule` is global; do not import a queue module.
- The glue runs each job under its own trace (the enqueuer's id, else `job:<queue>:<id>`) and logs `Job started`, `Job completed`, each retry and the permanent failure. Do not duplicate that: don't log `started`/`completed` for the job itself, and don't `log.error(...)` and rethrow just to report the failure. Log the processor's own milestones (a side effect done, a branch taken, a skipped step) with ids in the options. The processor owns persistence races, emails and other side effects.
- Logger: there is no logger provider. Inject `RequestService` and build `this.requestService.log('<channel>', { operation })` (channel from `LOG_CHANNELS`); inside a job it reads the job's trace id per line. Never flush logs; the worker writes the lines (see the `logging` skill).
- Final-attempt checks use `job.isFinalAttempt`.

## Worker job

1. **Handler**: add the job to the queue's `JobHandlers<...>` map in `apps/worker/src/jobs/job-registry.ts` (exhaustive). Media jobs: wrap with `lockedPerMedia(...)`.
2. **Consumer and limits**: register the queue in `jobs/message-consumers.ts` and give it a row in `QUEUE_LIMITS` (`core/queue/concurrency.ts`); repeatable jobs go in `jobs/schedules.ts` through `jobScheduler()`.
3. **Logs**: `runJobWithLogs` / `logPermanentJobFailure` from `@repo/messaging/utils` already log start, completion, retries and the final failure; log only the handler's own milestones (`workerLogger(channel, job, { operation })`).

## Inspecting a queue

Health checks and cleanup that must look at jobs (counts, a job by id, waiting/delayed/failed lists) use the `QueueInspector` port (`@Inject(QUEUE_INSPECTOR)`), never a queue object. Payloads are returned only with `{ withPayload: true }`; never log them (they can hold personal data).

## Tests

Drive consumers through the in-memory adapter, never a real Redis:

- Handler logic: `runHandler(consumer, { name, data, ... })` from `src/common/testing/message-job.ts`.
- The full path (start, retries, lifecycle and permanent-failure lines, `DeferJobError`): `createMemoryMessaging()`, `startQueueConsumer(...)`, `eventually(...)`, `storedJob(...)` or `runViaAdapter(...)` from `src/common/testing/memory-messaging.ts`.
- Nest DI specs that need the ports: `memoryMessagingTestModule()`.
- Worker: `apps/worker/src/__tests__/memory-messaging.ts`, `message-job.ts`. A new adapter must pass the conformance suite (`packages/messaging/.../__tests__/contract`).

Specs go in a `__tests__/` folder beside the code they cover.

## Races

- A deterministic jobId silently drops a second add while the first job exists: the producer must refuse (409) instead of answering success.
- Re-read the row before committing: it may have been marked deleted, moved or changed while the job waited.
- Write only the columns the job owns (a media job never writes `folder_id`).

## Checklist

- [ ] Queue + job constants (a new job on an existing queue is enough)
- [ ] Queue handle and job map in `packages/messaging/src/queues.ts`
- [ ] Job payload type if needed
- [ ] `JobDispatcher` method with a trailing `log: LogTraceCarrier` (never a raw queue); callers pass `requestService.traceCarrier()`
- [ ] Consumer extends `QueueConsumer<XJobs>` with a handler per job name (no `@Processor`, `GlobalProcessor`, `BullModule`, `@InjectQueue`)
- [ ] Provider added to the module (skip if already present); logs through `requestService.log(channel, { operation })`
- [ ] An enqueue call only if something must produce the job (service, task, or another consumer)
- [ ] Spec in `__tests__/` on the in-memory adapter

## After implementing

If this is a middle change (not a typo fix), follow `.agents/skills/api-verification/SKILL.md`.

## Related skills

- `.agents/skills/api-service/SKILL.md` — enqueue from the request path
- `.agents/skills/api-schema-types/SKILL.md` — job payload types
- `.agents/skills/api-mail/SKILL.md` — email side effects from the consumer
- `.agents/skills/api-nest-module/SKILL.md` — register the consumer
- `.agents/skills/full-api-module/SKILL.md` — composing this recipe with others
