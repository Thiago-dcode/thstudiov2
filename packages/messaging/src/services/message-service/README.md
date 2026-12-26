# Message service

Driver-neutral queues: producers, consumers, schedules, queue settings and read-only inspection behind five ports, with
BullMQ as the production adapter and an in-memory adapter for tests and local runs.

## Layout

```
packages/messaging/src/services/message-service/   (@repo/messaging)
  ports.ts                  every driver-neutral type: JobProducer, JobConsumer, JobScheduler,
                            QueueAdmin, QueueInspector, MessageJob, ConsumerOptions, ... (no bullmq/ioredis, not even types)
  define-queue.ts           defineQueue<Jobs>(name): the typed contract a domain declares once
  errors.ts                 UnrecoverableJobError, DeferJobError, ConsumerAlreadyRunningError
  enqueue-options.ts        option merging shared by every adapter
  schedule-validation.ts    argument checks shared by every scheduler/admin
  factory-message.service.ts  the ONLY place that constructs adapter classes
  index.ts                  the public surface: ports (types), defineQueue, errors, the factory
  adapters/
    bullmq/                 producer, consumer, scheduler, admin, inspector, defer, options, config
    in-memory/              producer, consumer, scheduler, admin, inspector, store, config
```

- **Composition root:** `config/messaging.ts` is the only non-test caller of
  `FactoryMessageService.create`. Apps get `jobProducer()`, `jobConsumer()`, `jobScheduler()`, `queueAdmin()` and
  `queueInspector()` from `@repo/messaging/config/messaging` and never see a driver. Importing it reads
  no env and opens no connection; `closeMessaging()` closes consumer, producer, scheduler, admin, inspector.
- **No `index.ts` under `adapters/**`:** `package.json` maps `./services/*` to
  `dist/src/services/*/index.js`, so an adapter folder without an index cannot be deep-imported.
- **Same lines on every adapter:** lifecycle lines go through `runJobWithLogs`, the permanent
  failure through `logPermanentJobFailure`, enqueues through `enqueueJob(s)` (`utils/job-trace`).
- **Handlers** resolve with the job result (JSON-serialisable, `undefined` for none), throw
  `UnrecoverableJobError` to skip retries, and throw `DeferJobError(ms)` to run again later without
  consuming an attempt.

## Adding an adapter

1. Implement the five ports (`JobProducer`, `JobConsumer`, `JobScheduler`, `QueueAdmin`, `QueueInspector`) under
   `adapters/<name>/`, with a `config.ts` declaring `<Name>MessageConfig { driver: '<name>'; ... }`.
   Do not add an `index.ts`.
2. Add `<Name>MessageConfig` to the `MessageServiceConfig` union and a case to
   `FactoryMessageService.create` that builds all five ports.
3. Add the driver to `MessageServiceDriverType` (`ports.ts`) and a case to `messagingConfig()`
   (`config/messaging.ts`).
4. Run the conformance suite against it: a `<name>.contract.test.ts` that calls
   `describeMessageServiceContract(label, createHarness)` from `__tests__/contract/` with a
   `ContractProbe` for the adapter's read side. `layout.test.ts` must keep passing.
5. Flip `messagingDriver` in `config/messaging.ts`.

The BullMQ suite (`adapters/bullmq/__tests__/bullmq.contract.test.ts`) needs a real Redis and runs
only when `MESSAGE_SERVICE_CONTRACT_REDIS_URL` is set:

```
MESSAGE_SERVICE_CONTRACT_REDIS_URL=redis://localhost:6379 pnpm --filter @repo/messaging test -- bullmq.contract
```

## BullMQ adapter: health

`ConsumerHandle.ping()` checks the worker's command connection (a real read) and its blocking
connection (the one that waits for jobs) is `ready`. A dead blocking connection with a live command
connection leaves a consumer that takes no jobs and logs nothing, so both are required. A
reconnect in progress makes `ping()` reject (the watchdog's repeated ticks absorb a brief one); before
the first connect it waits, bounded by the caller's timeout. A consumer that is paused, closed or not started reports it through
`isRunning()`, not through `ping()`.

## In-memory adapter limits

For tests and local use only; `messagingDriver` stays `'bullmq'`.

- Single process only: nothing is persisted and nothing crosses processes.
- `cron` schedules are recorded but never fire; `everyMs` schedules run on `setInterval`, cleared by
  the scheduler's `close()`.
- `rateLimit` is recorded only.
- `priority` orders waiting jobs (lower first, unset first of all), then FIFO.
- `removeOnComplete` / `removeOnFail` keep at most N finished jobs (`true` keeps none).
- `attempts` / `backoff` are honoured with timers: `fixed` waits `delayMs`, `exponential` waits
  `delayMs × 2^(attempt-1)`.
- Global concurrency is enforced as `min(local, global)`.
- `ping()` has no connection to check: it rejects only after `close()`.
