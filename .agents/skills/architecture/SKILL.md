---
name: architecture
description: Strict architecture boundaries, package responsibilities, and import rules. Use when adding imports, creating new modules, or when the user asks about package boundaries or dependency direction.
---

# Architecture Boundaries (STRICT)

## apps/api

- **NO imports from**: `apps/web`, `packages/frontend-lib`, `packages/ui`
- **Can import**: `packages/database`, `packages/common-lib`, `packages/backend-lib`, `packages/logging`, `packages/messaging`, `packages/media-compute`, `packages/payments`, `packages/ai`

## apps/intelligence

- Same rules as `apps/api`: **no imports from** `apps/*`, `packages/frontend-lib`, `packages/ui`; **can import** `packages/database`, `packages/common-lib`, `packages/backend-lib`, `packages/logging`, `packages/messaging`, `packages/media-compute`, `packages/payments`, `packages/ai`.

## apps/web

- **NO imports from**: `apps/api`
- **Can import**: `packages/ui`, `packages/common-lib`, `packages/frontend-lib`
- **Server-side only**: `packages/backend-lib` and `packages/logging` (`@repo/logging` reaches web code only through `@/lib/logging/logger`; web never imports `@repo/messaging`, `@repo/media-compute` or `@repo/payments`). Allowed in code that never reaches the browser: server actions (`"use server"`), Route Handlers, Server Components, `instrumentation.ts`, and modules starting with `import "server-only"`. **Never** from a Client Component (`"use client"`) or anything it imports, and never from `proxy.ts` (Edge runtime).
  - Prefer a `server-only` wrapper in `apps/web/src/lib/` over importing backend-lib all over the app (e.g. logging goes through `@/lib/logging/logger`, never `logService` from `@repo/logging` directly).
  - Turbopack **bundles** backend-lib (even if listed in `serverExternalPackages`) and may put a separate copy in each server bundle. Never rely on module state being shared between, say, `instrumentation.ts` and a server action: a wrapper that needs setup does it itself at module load (see `@/lib/logging/logger`). State that must be shared across bundle copies lives on `globalThis` under a `Symbol.for` key or in Redis (the log buffer is the Redis list `logs:pending`).
  - Anything backend-lib runs **at import time** must work in the web image, which ships without `pnpm-workspace.yaml` or a source tree: no `utils/paths` (it resolves the monorepo root on import), no eager env/filesystem reads.

## packages/ui

- **Pure UI only**. No business logic, API calls, DB access, or env access.
- Must be reusable and follow global design system.
- **Check before creating**: Always check if a component exists here first.

## packages/database

- **Single source of truth** for database access.
- All DB logic lives here. `apps/api` must **not** bypass this layer.
- Depends only on `@repo/common-lib` and `@repo/logging`: **never** on `@repo/backend-lib`, `@repo/payments`, `@repo/media-compute` or `@repo/messaging` (package.json or source). Its CLI, `dbcli`, is migrations and `gen:*` only. It exports `./cli` (`connectDb`, `migrate`, `rollback`, `migrateRefresh`, the prompts, `MOVED_TO_OPSCLI`) for CLIs.

## packages/ops

- `@repo/ops`: the `opscli` operations CLI (backup and restore, Stripe and S3 maintenance, media thumbnails, SEO requeue, seeds), shipped in its own on-demand image. A leaf: **nothing imports it**. It may import `@repo/database` (only through `@repo/database`, `/facades`, `/repositories/*` and `/cli`, never a relative or `dist` path, which would load a second DB client), `@repo/backend-lib`, `@repo/logging`, `@repo/messaging`, `@repo/media-compute`, `@repo/payments` and `@repo/common-lib`.

## packages/common-lib

- Cross-platform pure utilities. No framework-specific code.
- **Shared Types Source**:
  - Types/Interfaces → `src/types/`
  - Schemas → `src/schemas/`
  - Constants/Enums → `src/constants/`
- Avoid duplicating "web-only" vs "api-only" types; use `Pick`/`Omit`.

## packages/backend-lib / frontend-lib

- **backend-lib**: Services, domain logic (storage, mail, view, backup, the legacy `QueueHelper`, the critical-alert mail). No direct DB access. **Server-side only**: Node APIs are fine (fs, crypto, Redis), but it is imported by api, worker *and* the web server, so keep import-time side effects out of modules the web app loads. Can import `@repo/common-lib`, `@repo/logging`, `@repo/messaging`, `@repo/media-compute` (type-only, `CompressConfig`).
- **frontend-lib**: Hooks, formatters, state helpers. No API route definitions.

## Server packages split out of backend-lib

Each is server-side only and **never imports `@repo/backend-lib`** (package.json or source).

- **`packages/logging` (`@repo/logging`)**: `LogService`, the log buffer and drivers, the project layer `config/logging` (one factory per service), `setLogProcessService` and the critical-alert sink port (`setCriticalAlertSink`). Can import `@repo/common-lib` only. The web server loads it, so the import-time rules for backend-lib above apply.
- **`packages/messaging` (`@repo/messaging`)**: the message service (ports, `defineQueue`, BullMQ and in-memory adapters), its composition root `config/messaging`, and the job trace helpers (`utils/job-trace`, `utils` index: `enqueueJob`, `runJobWithLogs`, `isFinalAttempt`, `LogTraceCarrier`, ...). Can import `@repo/common-lib`, `@repo/logging`.
- **`packages/media-compute` (`@repo/media-compute`)**: compress service (sharp, ffmpeg), the local media compute (talks to storage only through its own `MediaObjectStore` port) and `utils/temp-dir`. Can import `@repo/common-lib` only.
- **`packages/payments` (`@repo/payments`)**: Stripe and PayPal payment services. Can import `@repo/common-lib`, `@repo/logging`.
- **`packages/ai` (`@repo/ai`)**: `AiSeoService`, `AiModerationService` and `config/ai` (`getAiModel()`), built directly on the Vercel AI SDK (`ai`, `@ai-sdk/openai`): no port or adapter layer. Token usage and moderation verdicts are enqueued directly with `JobDispatcher` (`@repo/messaging/job-dispatcher`), under the caller's trace carrier. Can import `@repo/common-lib`, `@repo/logging`, `@repo/messaging`. Depended on by api, worker and intelligence; backend-lib and ops do not depend on it.

Graph (`A ← B`: B depends on A): `common-lib ← logging ← messaging`, `logging ← payments`, `common-lib, logging, messaging ← ai ← api, worker, intelligence`, `common-lib ← media-compute`; `logging, messaging, media-compute ← backend-lib`; `common-lib, logging ← database ← api, worker, intelligence, ops`; `backend-lib, payments, media-compute, messaging ← ops` (api and worker also import them directly); `backend-lib, logging ← web`. It is test-enforced (no cycle, the allowed `@repo` imports per package, every imported `@repo` package declared in package.json and every declared one used): `packages/backend-lib/src/__tests__/package-graph.test.ts`.
