---
name: backend
description: Backend rules for NestJS, Database, Queues (BullMQ), Security, and Moderation. Use when working with apps/api, packages/database, packages/backend-lib, or when implementing API endpoints, services, or migrations.
---

# Backend Rules (NestJS)

## Core Patterns

- **Controllers**: Thin. No business logic. No direct DB calls.
- **Services**: Contain business logic. Use repositories for DB access.
- **DTOs**: Must validate input. Never trust frontend input.

## Database Contract (MANDATORY)

- **Source of Truth**: Migrations (`packages/database/src/migrations/`).
- **Contract**: Every migration must have a matching Schema and Type in `packages/common-lib`.
- **Naming**: Must match across DB, Schema, and Types.
- **Repositories**: Centralize DB access in `apps/api/src/v1/modules/**`. Services should prefer repositories over raw queries.

## Services (packages)

- Logging → `@repo/logging` (`config/logging`, `services/log-service`); messaging and job tracing → `@repo/messaging` (`config/messaging`, `services/message-service`, `utils`); media compression and compute → `@repo/media-compute`; Stripe and PayPal → `@repo/payments`. AI (`AiSeoService`, `AiModerationService`, `getAiModel()`) → `@repo/ai`. Storage, mail, view and the legacy `JobDispatcher` stay in `@repo/backend-lib`.
- Operational CLI (backups, seeds, Stripe/S3 maintenance, thumbnails) → `@repo/ops` (`opscli`); `dbcli` in `@repo/database` is migrations and `gen:*` only.

## Events & Queues (message service)

- **Pattern**: Event → Queue → Processor.
- **Services emit events** (via `EventEmitter2`), heavy work happens in processors.
- **Consumers (api `*.processor.ts`)**: extend `QueueConsumer<Jobs>` (`src/common/messaging/queue-consumer`) with an exhaustive handler map; they handle persistence, retries and side effects (e.g., `AiProcessor`). Recipe: `api-queue-processor`.
- **Message service (ports and adapters)**: new queue code declares its contract once with `defineQueue<Jobs>(name)` (`@repo/messaging/services/message-service`) and uses the ports from `@repo/messaging/config/messaging`: `jobProducer()`, `jobConsumer()`, `jobScheduler()`, `queueAdmin()`. Handlers get a driver-neutral `MessageJob` (`payload`, `attempt`, `isFinalAttempt`, `traceId`), return the job result, throw `UnrecoverableJobError` to skip retries and `DeferJobError(ms)` to run later without consuming an attempt.
- **BullMQ lives only in `packages/messaging/src/services/message-service/adapters/bullmq/`**. Nothing else imports `bullmq` for new code; adding an adapter follows the checklist in the message service's `README.md` and must pass the conformance suite. Neither the api, the worker nor backend-lib imports `bullmq`, `@nestjs/bullmq` or `ioredis`; api producers use `JobDispatcher` or the injected `JOB_PRODUCER`, inspection goes through the `QueueInspector` port (`QUEUE_INSPECTOR`).
- **The worker runs every queue through `jobConsumer()`** (`apps/worker/src/jobs/message-consumers.ts`, handlers in `jobs/job-registry.ts`, schedules in `jobs/schedules.ts`); it never imports `bullmq` (guarded by `apps/worker/src/__tests__/ports-and-adapters.spec.ts`).
- **The api runs its 21 consumers through `QueueConsumer`** (`apps/api/src/common/messaging/`: global `MessagingModule` with the `JOB_CONSUMER` / `JOB_PRODUCER` / `QUEUE_INSPECTOR` tokens, `ConsumerRegistry` read by health and the watchdog), guarded by `common/messaging/__tests__/no-bullmq-imports.spec.ts`. Keep queue names, job names, payloads, job ids and the `opts.telemetry` carrier unchanged: replicas of two releases share the same Redis. The consumer exposes the carrier as `MessageJob.traceId`. Shutdown: `main.ts` closes the messaging ports on SIGTERM bounded by `CONSUMER_CLOSE_TIMEOUT_MS`.

## Worker (`apps/worker`)

- **Layout**: `core/` is infrastructure (`bootstrap/` startup and shutdown, `queue/` concurrency and consumer options, `health/` the `/health` server on plain `node:http`, `logging/` `workerLogger`); `jobs/` wires queues to handlers (`queues.ts` the `defineQueue` handles, `job-registry.ts` exhaustive `JobHandlers` maps, `message-consumers.ts`, `schedules.ts`, `locked-per-media.ts`); `processors/` hold the domain work and take a `MessageJob`. Processors never import `bullmq` or a message-service adapter.
- **Concurrency** lives in one table, `QUEUE_LIMITS` (`core/queue/concurrency.ts`): `local` per replica, optional `global` across replicas (set in Redis at startup; cleared when absent). Correctness never depends on a concurrency setting: use a lock (below).
- **Every media job runs under the per-media lock**: register it through `lockedPerMedia(...)` in `job-registry.ts`, never take the lock inside a processor (guarded by `__tests__/media-lock-placement.spec.ts`). Busy → `DeferJobError(15 s + jitter)`: the job runs later without using an attempt. Only a busy lock of the `MEDIA` namespace for this media defers; anything else is rethrown.
- **Last write wins by sequence, not by timing**: when a user can request the same change repeatedly (video cover), the api claims `seq = requested_seq + 1` (`RETURNING`) and puts it in the payload; the job skips if a newer request exists or it was already applied, and the final write is conditional and records `applied_seq` (`MediaRepository.applyVideoCover`). Use this pattern instead of global concurrency 1 for "latest request wins".
- **Shutdown is bounded** (`core/bootstrap/shutdown.ts`): consumers close ≤ 2.5 s, `closeMessaging()` ≤ 1 s, log settle ≤ 5 s, then the DB pool and the health server; a watchdog exits 1 at `WORKER_SHUTDOWN_TIMEOUT_MS` (default 9.5 s, under Docker's 10 s grace). Raise it only together with the container's `stop_grace_period`. A step that fails is printed and the next still runs.

## Security & Moderation

- **Moderation**: Pre-publication requirement. Stored in `media_moderations`. Severity 0-10.
- **Strikes**: Enforced via global guard. Block mutating requests if threshold (`STRIKES_TO_BAN`) is reached.
- **Uploads**: Validated on backend (MIME type + Magic bytes). Metadata stripped.

## Ownership, races, deletes

- Ownership is checked at the request (pipe / DTO decorator) and again in the service: `api-http-endpoint`, `api-service`.
- Nothing runs over a busy media (409); jobs re-read before commit: `api-service`, `api-queue-processor`.
- Serialising work on one entity: a Postgres advisory lock through its repository (`withMediaLock`, `withStorageLock`), namespaces in `ADVISORY_LOCK_NAMESPACE`: `api-repository`.
- Media delete is a mark; marked and non-public media are never loaded for users or visitors: `api-repository`.
- Folder trees: no cycles, no root changes, no cross-user ids: `api-repository`.
