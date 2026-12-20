# opscli (`@repo/ops`): the operations CLI, run on demand (`infrastructure/scripts/opscli-prod.sh`,
# compose service `ops` under `profiles: [ops]`). It never serves traffic. Migrations stay in the
# api image (`dbcli migrate`, deploy-app.sh step 4).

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
    pnpm turbo run build --filter=@repo/ops...

# ─── Stage 2: runner ─────────────────────────────────────────────────────────
FROM node:24-bookworm-slim AS runner

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
ENV NODE_ENV=production

# pg_restore for `db:restore`. Debian bookworm ships client 15, which matches the postgres:15
# server in compose — pg_restore refuses a dump from a server newer than itself.
RUN apt-get update \
  && apt-get install -y --no-install-recommends postgresql-client \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /workspace

# IMPORTANT: copy only manifests first, then install. Keeping the prod install
# above the dist COPYs means the (slow) install layer stays cached on code-only
# changes — it is re-run solely when a package.json / lockfile / patch changes.
COPY --from=builder /workspace/packages/ops/package.json ./packages/ops/package.json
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
COPY --from=builder /workspace/packages/ops/dist ./packages/ops/dist
COPY --from=builder /workspace/packages/common-lib/dist ./packages/common-lib/dist
COPY --from=builder /workspace/packages/backend-lib/dist ./packages/backend-lib/dist
COPY --from=builder /workspace/packages/logging/dist ./packages/logging/dist
COPY --from=builder /workspace/packages/messaging/dist ./packages/messaging/dist
COPY --from=builder /workspace/packages/media-compute/dist ./packages/media-compute/dist
COPY --from=builder /workspace/packages/payments/dist ./packages/payments/dist
COPY --from=builder /workspace/packages/database/dist ./packages/database/dist

# Category thumbnails: categories.ts reads them from `process.cwd()/src/seeds/categories-images`.
# tsc does not copy .jpg files into dist, and compose does not mount this folder (it is tracked).
COPY --from=builder /workspace/packages/ops/src/seeds/categories-images ./packages/ops/src/seeds/categories-images

# Seeds load `dist/src/seeds/*.js` and read their assets from `process.cwd()/src/seeds/...`
# (mounted by compose), so the CLI runs from the package directory.
WORKDIR /workspace/packages/ops

# Drop root — see apps/api/Dockerfile for why there is no recursive chown.
USER node

ENTRYPOINT ["node", "dist/src/bin/cli.js"]
