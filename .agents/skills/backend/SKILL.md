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

- Logging → `@repo/logging` (`config/logging`, `services/log-service`); messaging and job tracing → `@repo/messaging` (`config/messaging`, `services/message-service`, `utils`); media compression and compute → `@repo/media-compute`; Stripe and PayPal → `@repo/payments`. Storage, mail, view, AI and the legacy `QueueHelper` stay in `@repo/backend-lib`.
- Operational CLI (backups, seeds, Stripe/S3 maintenance, thumbnails) → `@repo/ops` (`opscli`); `dbcli` in `@repo/database` is migrations and `gen:*` only.

## Events & Queues (BullMQ)

- **Pattern**: Event → Queue → Processor.
- **Services emit events** (via `EventEmitter2`), heavy work happens in processors.
- **Processors**: Handle persistence, retries, and side effects (e.g., `AiProcessor`).
- **Message service (ports and adapters)**: new queue code declares its contract once with `defineQueue<Jobs>(name)` (`@repo/messaging/services/message-service`) and uses the ports from `@repo/messaging/config/messaging`: `jobProducer()`, `jobConsumer()`, `jobScheduler()`, `queueAdmin()`. Handlers get a driver-neutral `MessageJob` (`payload`, `attempt`, `isFinalAttempt`, `traceId`), return the job result, throw `UnrecoverableJobError` to skip retries and `DeferJobError(ms)` to run later without consuming an attempt.
- **BullMQ lives only in `packages/messaging/src/services/message-service/adapters/bullmq/`**. Nothing else imports `bullmq` for new code; adding an adapter follows the checklist in the message service's `README.md` and must pass the conformance suite. Legacy exception, until migrated: backend-lib's `QueueHelper` (`utils/queue-helper.ts`) and mail-service still import `bullmq` directly.
- **The worker runs every queue through `jobConsumer()`** (`apps/worker/src/jobs/message-consumers.ts`, handlers in `jobs/job-registry.ts`, schedules in `jobs/schedules.ts`); it never imports `bullmq` (guarded by `apps/worker/src/__tests__/ports-and-adapters.spec.ts`).
- **Legacy, until migrated**: the api's `QueueHelper` producers and its `@nestjs/bullmq` processors still use BullMQ directly. Keep their queue names, job names, payloads and `opts.telemetry` carrier unchanged; the consumer exposes that carrier as `MessageJob.traceId`.

## Security & Moderation

- **Moderation**: Pre-publication requirement. Stored in `media_moderations`. Severity 0-10.
- **Strikes**: Enforced via global guard. Block mutating requests if threshold (`STRIKES_TO_BAN`) is reached.
- **Uploads**: Validated on backend (MIME type + Magic bytes). Metadata stripped.

## Ownership, races, deletes

- Ownership is checked at the request (pipe / DTO decorator) and again in the service: `api-http-endpoint`, `api-service`.
- Nothing runs over a busy media (409); jobs re-read before commit: `api-service`, `api-queue-processor`.
- Media delete is a mark; marked and non-public media are never loaded for users or visitors: `api-repository`.
- Folder trees: no cycles, no root changes, no cross-user ids: `api-repository`.
