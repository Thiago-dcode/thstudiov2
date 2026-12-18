---
name: api-queue-processor
description: >-
  Add a BullMQ queue, job, QueueHelper method, and NestJS processor. Use when the
  user asked for a processor, a job, async side effects, retries, or deferred
  persistence — not because a module or HTTP endpoint exists.
---

# API Recipe: Queue + Processor (BullMQ)

Use when the user asked for a processor, a job, or async side effects (email, retries, deferred persistence). Do **not** add a queue because a module or HTTP endpoint exists.

Canonical references:

- `packages/backend-lib/src/utils/queue-helper.ts`
- `apps/api/src/v1/modules/wait-list/wait-list.processor.ts`
- `packages/common-lib/src/constants/queues.ts`
- `apps/api/src/common/processors/global.processor.ts`

Redis is already configured in `apps/api/src/app.module.ts` (`BullModule.forRootAsync`). Register only this module's queue name.

Flow: **service enqueues via `QueueHelper` → processor handles the job**.

Never call `queue.add()` from a service or processor. Add a `QueueHelper` static method and use that.

**Two paths — pick by who consumes the job:**

- **The worker consumes it** (media, backups, logs, anything heavy): use the message service, not this BullMQ recipe. See "Worker job (message service)" below.
- **An api module consumes it** (legacy, until the api is migrated): the `QueueHelper` + `@nestjs/bullmq` recipe in the rest of this file.

## Worker job (message service)

Ports and adapters: code depends on the ports (`@repo/messaging/services/message-service`, `@repo/messaging/config/messaging`), never on `bullmq`. BullMQ is one adapter under `packages/messaging/src/services/message-service/adapters/bullmq/`; an in-memory adapter backs tests.

1. **Contract**: queue/job constants in `common-lib` `constants/queues.ts`; declare the queue once with its job map, `export const xQueue = defineQueue<{ [JOB_X]: XPayload }>(X_QUEUE)` (worker: `jobs/queues.ts`; shared with a producer in backend-lib: `utils/<x>-queue.ts`, like `media-thumbnail-queue.ts`). Job names and payloads are type-checked from the handle; a name can't be paired with another job's payload.
2. **Producer**: `await jobProducer().enqueue(xQueue, JOB_X, payload, { jobId, attempts, backoff, ... })` (wrap it in a `QueueHelper` method if callers already go through it, keeping the trailing `carrier`). Same `jobId` rules as below.
3. **Handler**: add the job to the queue's `JobHandlers<...>` map in `apps/worker/src/jobs/job-registry.ts` (the map is exhaustive: a missing job name is a type error). The handler receives a `MessageJob` (`payload`, `attempt`, `isFinalAttempt`, `traceId`) and returns the result. Throw `UnrecoverableJobError` to skip retries, `DeferJobError(ms)` to run later without using an attempt. Media jobs: wrap with `lockedPerMedia(...)`.
4. **Consumer and limits**: register the queue in `jobs/message-consumers.ts` and give it a row in `QUEUE_LIMITS` (`core/queue/concurrency.ts`); repeatable jobs go in `jobs/schedules.ts` through `jobScheduler()`.
5. **Logs**: `runJobWithLogs` / `logPermanentJobFailure` from `@repo/messaging/utils` already log start, completion, retries and the final failure; log only the handler's own milestones (`workerLogger(channel, job, { operation })`).
6. **Tests**: drive the handler through the in-memory adapter (`apps/worker/src/__tests__/memory-messaging.ts`, `message-job.ts`), never a real Redis. A new adapter must pass the conformance suite (`packages/messaging/.../__tests__/contract`).

## Constants and payload

In `packages/common-lib/src/constants/queues.ts`:

- Queue: `export const <ENTITY>_QUEUE = '<kebab-entity>' as const;` (reuse the existing queue if the module already has one).
- Job: `export const JOB_<ACTION> = '<kebab-action>' as const;`

Job payload type in `packages/common-lib/src/types/<entity>.ts` only if the worker needs fields the public HTTP DTO does not have. Wait-list: `CreateWaitListJobInput` adds `language`.

## QueueHelper method

Add a static method on `QueueHelper` that takes a trailing `carrier?: LogTraceCarrier` (`@repo/messaging/utils`) and forwards it to `enqueueJob(queue, name, data, opts, carrier)`, so the job carries the caller's trace id and context. Default options unless `queue-helper.ts` documents a special case:

```ts
{
  jobId: `<entity>-${uniqueKey}`,
  priority: 10,
  removeOnComplete: true,
  attempts: 3,
  backoff: { type: 'exponential', delay: 1000 },
}
```

`jobId` rules:

- **Deterministic (no timestamp)** — one pending job per key; BullMQ rejects a duplicate id. Wait-list create: `wait-list-create-${email}`. SEO: `single-entity-metadata-${entity}-${id}`. Also set `removeOnFail: true` so a failed job does not block a later enqueue.
- **Unique (include `Date.now()`)** — every enqueue runs (metrics, LLM usage).
- Batch / fire-and-forget may omit `jobId` (wait-list invite batch).

If the service uses a deterministic `jobId`, treat “job already exists” as success (`WaitListService.create`).

## Module wiring

```ts
imports: [
  BullModule.registerQueue(
    { name: <ENTITY>_QUEUE },
    // plus any other queues this processor/service enqueues into
  ),
],
providers: [
  <Entity>Processor,
],
```

There is no logger provider: inject `RequestService` and build the logger in the method, `const log = this.requestService.log('<channel>', { operation: JOB_<ACTION> })` (channel from `LOG_CHANNELS`). Inside a job it reads the job's trace id (the enqueuer's) per line. No log queue to register: the worker flushes the shared log buffer (see the `logging` skill). If the module already registers the queue, only add the new job constant, helper method, and `switch` case.

## Enqueue and consume

Service: `@InjectQueue(<ENTITY>_QUEUE)`, call the helper, return immediately.

```ts
@InjectQueue(WAIT_LIST_QUEUE) private readonly waitListQueue: Queue

await QueueHelper.createWaitListEntryJob({ email, language }, this.requestService.traceCarrier());
```

Processor: `@Processor(<ENTITY>_QUEUE)`, extend `GlobalProcessor`, `switch (job.name)`, rethrow so BullMQ retries. Unknown job names throw. Never flush logs (no `finally` for it): `GlobalProcessor` runs the job in its own trace (the enqueuer's id) with start/completed lines, and the worker writes the lines. For a final-attempt check use `isFinalAttempt(job)` (`@repo/messaging/utils`).

```ts
@Processor(WAIT_LIST_QUEUE)
export class WaitListProcessor extends GlobalProcessor {
  async process(job: Job): Promise<unknown> {
    switch (job.name) {
      case JOB_CREATE_WAIT_LIST_ENTRY:
        return await this.createWaitListEntry(job.data);
      default:
        throw new Error(`Job name "${job.name}" not recognized`);
    }
  }
}
```

`GlobalProcessor` already logs job start, completion, each retry and the permanent failure. Do not duplicate that: don't log `started`/`completed` for the job itself, and don't `log.error(...)` and rethrow just to report the failure. Log the processor's own milestones (a side effect done, a branch taken, a skipped step) with ids in the options. The processor owns persistence races, emails, and other side effects.

## Races

- A deterministic jobId silently drops a second add while the first job exists: the producer must refuse (409) instead of answering success.
- Re-read the row before committing: it may have been marked deleted, moved or changed while the job waited.
- Write only the columns the job owns (a media job never writes `folder_id`).

## Processor-only checklist

- [ ] Queue + job constants (new job on an existing queue is enough)
- [ ] Job payload type if needed
- [ ] `QueueHelper` method with a trailing `carrier?: LogTraceCarrier` (never raw `queue.add`); callers pass `requestService.traceCarrier()` (`apiTraceCarrier()` outside DI)
- [ ] Processor on `GlobalProcessor` with a `job.name` case
- [ ] Module `registerQueue` + processor provider (skip if already present); the processor logs through `requestService.log(channel, { operation })`, no logger provider
- [ ] An enqueue call only if something must produce the job (service, task, or another processor)

## After implementing

If this is a middle change (not a typo fix), follow `.agents/skills/api-verification/SKILL.md`.

## Related skills

- `.agents/skills/api-service/SKILL.md` — enqueue from the request path
- `.agents/skills/api-schema-types/SKILL.md` — job payload types
- `.agents/skills/api-mail/SKILL.md` — email side effects from the processor
- `.agents/skills/api-nest-module/SKILL.md` — register the queue and processor
- `.agents/skills/full-api-module/SKILL.md` — composing this recipe with others
