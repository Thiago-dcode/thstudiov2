# ─── Stage 1: builder ────────────────────────────────────────────────────────
FROM node:24-bookworm-slim AS builder

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
ENV CI=true

WORKDIR /workspace

RUN corepack enable

# Dependency layer: invalidated when the lockfile, root manifest, or patches change.
# package.json has to be here so corepack can read packageManager before pnpm runs.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches ./patches
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store pnpm fetch

COPY turbo.json tsconfig.json ./
COPY apps ./apps
COPY packages ./packages

RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store pnpm install --frozen-lockfile --prefer-offline

# Mount Turbo's task cache so unchanged packages are restored instead of recompiled.
RUN --mount=type=cache,id=turbo-cache,target=/root/.cache/turbo \
    pnpm turbo run build --filter=@repo/worker...

# ─── Stage 2: runner ─────────────────────────────────────────────────────────
FROM node:24-bookworm-slim AS runner

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
ENV NODE_ENV=production

# pg_dump / pg_restore for the daily database backup. Debian bookworm ships client 15, which
# matches the postgres:15 server in compose — pg_dump refuses a server newer than itself.
RUN apt-get update \
  && apt-get install -y --no-install-recommends postgresql-client \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /workspace

# IMPORTANT: copy only manifests first, then install. Keeping the prod install
# above the dist COPYs means the (slow) install layer stays cached on code-only
# changes — it is re-run solely when a package.json / lockfile / patch changes.
COPY --from=builder /workspace/apps/worker/package.json ./apps/worker/package.json
COPY --from=builder /workspace/packages/common-lib/package.json ./packages/common-lib/package.json
COPY --from=builder /workspace/packages/backend-lib/package.json ./packages/backend-lib/package.json
COPY --from=builder /workspace/packages/logging/package.json ./packages/logging/package.json
COPY --from=builder /workspace/packages/messaging/package.json ./packages/messaging/package.json
COPY --from=builder /workspace/packages/media-compute/package.json ./packages/media-compute/package.json
COPY --from=builder /workspace/packages/payments/package.json ./packages/payments/package.json
COPY --from=builder /workspace/packages/database/package.json ./packages/database/package.json
COPY --from=builder /workspace/package.json ./package.json
COPY --from=builder /workspace/pnpm-workspace.yaml ./pnpm-workspace.yaml
COPY --from=builder /workspace/pnpm-lock.yaml ./pnpm-lock.yaml
COPY --from=builder /workspace/patches ./patches

# Install production dependencies only (cached unless dependencies change).
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    corepack enable && \
    pnpm install --frozen-lockfile --prod

# Built artifacts change on every code edit, so copy them AFTER the install layer.
COPY --from=builder /workspace/apps/worker/dist ./apps/worker/dist
COPY --from=builder /workspace/packages/common-lib/dist ./packages/common-lib/dist
COPY --from=builder /workspace/packages/backend-lib/dist ./packages/backend-lib/dist
COPY --from=builder /workspace/packages/logging/dist ./packages/logging/dist
COPY --from=builder /workspace/packages/messaging/dist ./packages/messaging/dist
COPY --from=builder /workspace/packages/media-compute/dist ./packages/media-compute/dist
COPY --from=builder /workspace/packages/payments/dist ./packages/payments/dist
COPY --from=builder /workspace/packages/database/dist ./packages/database/dist

EXPOSE 8081

# Drop root — see apps/api/Dockerfile for why there is no recursive chown.
USER node

CMD ["node", "apps/worker/dist/main.js"]
