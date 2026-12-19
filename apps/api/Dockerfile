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
    pnpm turbo run build --filter=@repo/api...

# ─── Stage 2: runner ─────────────────────────────────────────────────────────
FROM node:24-bookworm-slim AS runner

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
ENV NODE_ENV=production

WORKDIR /workspace

# IMPORTANT: copy only manifests first, then install. Keeping the prod install
# above the dist COPYs means the (slow) install layer stays cached on code-only
# changes — it is re-run solely when a package.json / lockfile / patch changes.
COPY --from=builder /workspace/apps/api/package.json ./apps/api/package.json
COPY --from=builder /workspace/packages/common-lib/package.json ./packages/common-lib/package.json
COPY --from=builder /workspace/packages/backend-lib/package.json ./packages/backend-lib/package.json
COPY --from=builder /workspace/packages/logging/package.json ./packages/logging/package.json
COPY --from=builder /workspace/packages/ai/package.json ./packages/ai/package.json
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
COPY --from=builder /workspace/apps/api/dist ./apps/api/dist
COPY --from=builder /workspace/packages/common-lib/dist ./packages/common-lib/dist
COPY --from=builder /workspace/packages/backend-lib/dist ./packages/backend-lib/dist
COPY --from=builder /workspace/packages/logging/dist ./packages/logging/dist
COPY --from=builder /workspace/packages/ai/dist ./packages/ai/dist
COPY --from=builder /workspace/packages/messaging/dist ./packages/messaging/dist
COPY --from=builder /workspace/packages/media-compute/dist ./packages/media-compute/dist
COPY --from=builder /workspace/packages/payments/dist ./packages/payments/dist
COPY --from=builder /workspace/packages/database/dist ./packages/database/dist

EXPOSE 8080

# Drop root. The node images ship an unprivileged `node` user (uid 1000) for this.
#
# Deliberately no `chown -R /workspace`: application files stay root-owned and
# world-readable, so the process can read them but cannot rewrite its own code — a
# recursive chown would also duplicate the whole node_modules tree into a new layer.
# The only path the API writes to is the bind-mounted /workspace/storage/logs, which
# the deploy script chowns to uid 1000 on the host.
USER node

CMD ["node", "apps/api/dist/main"]
