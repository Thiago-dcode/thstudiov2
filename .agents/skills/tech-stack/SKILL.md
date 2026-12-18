---
name: tech-stack
description: High-level tech stack, project structure, and core principles. Use when starting work, onboarding, or when the user asks about project structure or tech choices.
---

# Tech Stack & Structure

## Project Structure

- `apps/api` → NestJS backend
- `apps/web` → Next.js frontend
- `apps/intelligence` → Hono service (ESM)
- `packages/ui` → Reusable UI components (design system)
- `packages/database` → Custom ORM & database entry point
- `packages/common-lib` → Shared cross-platform utilities
- `packages/backend-lib` → Server-side-only shared logic (api, worker, and web server code — never the browser)
- `packages/logging` → `@repo/logging`: LogService, log buffer, per-service logger factories (server-only)
- `packages/messaging` → `@repo/messaging`: message service ports and adapters (BullMQ), job trace helpers
- `packages/media-compute` → `@repo/media-compute`: image/video compression (sharp, ffmpeg) and the local media compute
- `packages/payments` → `@repo/payments`: Stripe and PayPal payment services
- `packages/frontend-lib` → Frontend-only shared logic

## Environments (since 2026-11-26)

There are exactly **two** environments: **local** (your machine, `.env`) and **production** (`a11studio.com`, `.env.prod`, `infrastructure/scripts/dbcli-prod.sh`, `CI / Prod` on `main`).

**There is no dev/staging environment any more.** Ignore any leftover dev artefacts (`.env.dev`, `dbcli-dev.sh`, `compose.dev.yaml`, `.github/workflows/dev.yml` deploy job, the `develop` branch, `dev.a11studio.com`, the old dev droplet). Never plan, verify, migrate, seed, deploy or debug against "dev". Verify locally, then ship to prod. Rollout steps in plans and PRs list only local and prod.

## Package Manager

- **pnpm**: used for monorepo management and package resolution.

## Styling & UI

- **Global Styles**: Always use CSS variables and theme tokens defined in `@packages/ui/src/styles/globals.css`.
- **Screen Sizes**: Use standard breakpoints (e.g., `phone`, `tablet`, `laptop`, `desktop`) for responsive design.
- **Colors**: Use semantic color variables like `--color-bg`, `--color-text`, `--color-accent`, etc., instead of hardcoded hex/rgb values.
- **Spacing & Sizes**: Maintain consistency by using CSS variables for spacing (padding, margin) and component sizes.
- **Layout Stability**: Avoid UI shifting (Cumulative Layout Shift) by using skeleton loaders, fixed-size containers for dynamic content, and proper `next/image` usage.

## Core Principles

- **Clean Architecture Monorepo**: Every layer has a responsibility. Every package has a boundary.
- **Consistency**: UI, naming, and code style must be consistent.
- **No Shortcuts**: Prefer domain separation over convenience. Clean architecture > speed.
