#!/usr/bin/env bash
# =============================================================================
# deploy-app.sh — TH Studio deployment script for the dev and prod servers
#
# Usage:
#   ./infrastructure/scripts/deploy-app.sh <dev|prod> [--skip-pull] [--skip-migrate]
#
# Environment:
#   GHCR_USER, GHCR_TOKEN   Required unless --skip-pull. The server's docker logs in to
#                           ghcr.io with them before pulling. The CI deploy action passes
#                           them in the environment, never on the command line.
#
# Options:
#   --skip-pull     Skip the GHCR login and the pull; use images already on the host
#   --skip-migrate  Skip DB migrations
#
# Images are built in GitHub Actions and published to GHCR (see docs/deploy-ghcr.md).
# Boot persistence is handled by systemd (a11studio-<env>.service).
# =============================================================================

set -euo pipefail

# The whole script is one { … } block so bash parses it fully before running it. Step 1
# `git pull`s this very file; without the block bash keeps reading the rewritten file
# at its old byte offset, which once skipped the certificate pre-flight in step 1b.
{

# ── Colour helpers ────────────────────────────────────────────────────────────
RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'; CYAN='\033[0;36m'; NC='\033[0m'
info()    { echo -e "${CYAN}[deploy]${NC} $*"; }
success() { echo -e "${GREEN}[deploy]${NC} $*"; }
warn()    { echo -e "${YELLOW}[deploy]${NC} $*"; }
error()   { echo -e "${RED}[deploy]${NC} $*" >&2; }

# ── Resolve target environment ────────────────────────────────────────────────
TARGET="${1:-}"
case "$TARGET" in
  dev|prod) shift ;;
  *)
    error "Usage: $0 <dev|prod> [--skip-pull] [--skip-migrate]"
    exit 1
    ;;
esac

case "$TARGET" in
  dev)
    BRANCH=develop
    COMPOSE_FILE_NAME=infrastructure/docker/compose.dev.yaml
    NGINX_SRC=infrastructure/nginx/dev
    IMAGE_TAG_DEFAULT=develop
    RENEW_CERTS_CMD="./infrastructure/scripts/renew-certs.sh dev"
    ;;
  prod)
    BRANCH=main
    COMPOSE_FILE_NAME=infrastructure/docker/compose.prod.yaml
    NGINX_SRC=infrastructure/nginx/pro
    IMAGE_TAG_DEFAULT=main
    RENEW_CERTS_CMD="./infrastructure/scripts/renew-certs.sh"
    ;;
esac

# ── Resolve script / repo root ────────────────────────────────────────────────
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
COMPOSE_FILE="$REPO_ROOT/$COMPOSE_FILE_NAME"
COMPOSE="docker compose --project-directory $REPO_ROOT -f $COMPOSE_FILE"

# ── Parse flags ───────────────────────────────────────────────────────────────
SKIP_PULL=false
SKIP_MIGRATE=false

for arg in "$@"; do
  case $arg in
    --skip-pull|--skip-build) SKIP_PULL=true ;;
    --skip-migrate)           SKIP_MIGRATE=true ;;
    --skip-assets)
      warn "--skip-assets is deprecated (api static assets removed); ignoring."
      ;;
    --no-cache)
      warn "--no-cache is ignored: images are pulled from GHCR, not built on this host."
      ;;
    *)
      error "Unknown argument: $arg"
      exit 1
      ;;
  esac
done

# ── Ensure runtime directories exist ─────────────────────────────────────────
mkdir -p "$REPO_ROOT/logs"

# ── Sanity checks ─────────────────────────────────────────────────────────────
if [[ ! -f "$REPO_ROOT/.env" ]]; then
  error ".env not found at $REPO_ROOT/.env — aborting."
  exit 1
fi

if [[ ! -f "$COMPOSE_FILE" ]]; then
  error "compose file not found: $COMPOSE_FILE — aborting."
  exit 1
fi

if ! grep -qE '^DOCKER_IMAGE_OWNER=.+$' "$REPO_ROOT/.env"; then
  error "DOCKER_IMAGE_OWNER is not set in .env — see docs/deploy-ghcr.md"
  exit 1
fi

# Turnstile keys (sign-up bot check). The api refuses to boot in production with a blank or
# Cloudflare test key, and recreating the api with one takes the whole site down (web waits on a
# healthy api). So check the value compose will pass, here, before pulling or recreating anything,
# while the old stack keeps running. The parsing lives in check-turnstile-env.sh (also runnable by
# hand on the server); it prints PASS/ABORT per key, never a value.
if [[ ! -r "$SCRIPT_DIR/check-turnstile-env.sh" ]]; then
  error "check-turnstile-env.sh not found next to deploy-app.sh — aborting."
  exit 1
fi
# shellcheck source=check-turnstile-env.sh
source "$SCRIPT_DIR/check-turnstile-env.sh"
if ! turnstile_env_check "$REPO_ROOT/.env" >&2; then
  error "Turnstile keys in .env are missing, blank or Cloudflare test keys — aborting."
  exit 1
fi

info "Target    : $TARGET (branch $BRANCH)"
info "Repo root : $REPO_ROOT"
info "Compose   : $COMPOSE_FILE"
info "Images    : ghcr.io/<DOCKER_IMAGE_OWNER>/a11studio-$TARGET-*:${DOCKER_IMAGE_TAG:-$IMAGE_TAG_DEFAULT} (from .env)"
echo ""

# ── Step 1: Git pull ──────────────────────────────────────────────────────────
info "Step 1/6 — Pulling latest code from origin/$BRANCH …"
cd "$REPO_ROOT"

CURRENT_BRANCH=$(git rev-parse --abbrev-ref HEAD)
if [[ "$CURRENT_BRANCH" != "$BRANCH" ]]; then
  warn "Current branch is '$CURRENT_BRANCH', not '$BRANCH'. Checking out $BRANCH …"
  git checkout "$BRANCH"
fi

git fetch origin
BEFORE=$(git rev-parse HEAD)
git pull origin "$BRANCH"
AFTER=$(git rev-parse HEAD)

if [[ "$BEFORE" == "$AFTER" ]]; then
  info "Already up to date ($(git rev-parse --short HEAD))."
else
  info "Updated $(git rev-parse --short "$BEFORE")..$(git rev-parse --short "$AFTER")"
  git log --oneline "$BEFORE..$AFTER"
fi
echo ""

# ── Step 1b: Sync nginx config from the tracked source ────────────────────────
# The compose file mounts ./nginx, but the reviewed config lives in ./$NGINX_SRC.
# Copy on every deploy so security changes can't sit in git while the running proxy
# keeps an older hand-copied config.
info "Step 1b/6 — Syncing nginx config ($NGINX_SRC → nginx) …"
if [[ -d "$NGINX_SRC" ]]; then
  # nginx refuses to start when an ssl_certificate file is missing. `nginx -t` in step 5 would
  # reject such a config, but only after the app containers were already recreated, so check
  # every referenced cert here, before the pull and the migrations, and abort while nothing
  # has changed yet.
  for cert in $(grep -hoE '/etc/letsencrypt/live/[^;[:space:]]+' "$NGINX_SRC"/conf.d/*.conf | sort -u); do
    if ! $COMPOSE run --rm --no-deps --entrypoint test nginx -s "$cert"; then
      error "Certificate $cert referenced by $NGINX_SRC is not in the certbot_certs volume."
      error "Issue it first: $RENEW_CERTS_CMD — aborting before nginx is changed."
      exit 1
    fi
  done
  # Keep the previous config so step 5 can put it back if the new one fails `nginx -t`.
  # Otherwise a bad config stays on disk and fails the next time the nginx container restarts.
  rm -rf nginx.prev
  if [[ -d nginx ]]; then cp -r nginx nginx.prev; fi
  mkdir -p nginx
  cp -r "$NGINX_SRC"/. nginx/
  success "nginx config synced."
else
  warn "$NGINX_SRC/ not found — leaving nginx/ untouched."
fi
echo ""

# ── Step 1c: Ownership for bind-mounted writable paths ────────────────────────
# The api/worker containers run as uid 1000 (`node`), not root. The log directory is
# a host bind mount, so it must be writable by that uid or file logging silently fails.
info "Step 1c/6 — Ensuring storage/logs is writable by the container user …"
mkdir -p storage/logs
chown -R 1000:1000 storage/logs || warn "Could not chown storage/logs — check file logging after deploy."
echo ""

# ── Step 2: Log in to GHCR and pull prebuilt images ───────────────────────────
if [[ "$SKIP_PULL" == false ]]; then
  : "${GHCR_USER:?GHCR_USER is not set — the deploy action must pass it (see docs/deploy-ghcr.md).}"
  : "${GHCR_TOKEN:?GHCR_TOKEN is not set — the deploy action must pass it (see docs/deploy-ghcr.md).}"
  info "Step 2/6 — Logging in to GHCR and pulling prebuilt images (api, worker, web, ops) …"
  # Piped, never passed as an argument, so the token stays out of the process list.
  printf '%s' "$GHCR_TOKEN" | docker login ghcr.io -u "$GHCR_USER" --password-stdin
  if ! $COMPOSE pull api worker web; then
    error "Failed to pull images from GHCR."
    error "Check the GHCR token and package access: docs/deploy-ghcr.md"
    exit 1
  fi
  success "Images pulled."
  # The on-demand opscli image, pulled on its own so a problem with it never blocks the
  # migrations and the app rollout. `--profile ops`: ops is under profiles: [ops], so it is
  # only addressable with the profile on.
  if $COMPOSE --profile ops pull ops; then
    success "ops image pulled."
    # The deploy action exports DOCKER_IMAGE_TAG=sha-<commit>, so the pull above fetched that tag.
    # opscli-prod.sh runs later from a plain shell, where compose reads the tag from .env (usually
    # `main`) and `compose run` never pulls an image that already exists. Without this retag the
    # `:main` ops image stays frozen at the first one ever pulled and opscli runs stale code (e.g.
    # an old db:seed). Point the .env tag at the image we just pulled.
    ops_ref="$($COMPOSE --profile ops config --images 2>/dev/null | grep "/a11studio-$TARGET-ops:" | head -n1 || true)"
    env_tag="$(grep -E '^DOCKER_IMAGE_TAG=' "$REPO_ROOT/.env" | tail -n1 | cut -d= -f2- | tr -d "\"' \r" || true)"
    env_tag="${env_tag:-$IMAGE_TAG_DEFAULT}"
    if [[ -n "$ops_ref" && "${ops_ref##*:}" != "$env_tag" ]]; then
      if docker image tag "$ops_ref" "${ops_ref%:*}:$env_tag"; then
        success "ops image tagged ${ops_ref%:*}:$env_tag (what opscli-prod.sh runs)."
      else
        warn "Could not tag the ops image as :$env_tag — opscli-prod.sh may run a stale image."
      fi
    fi
  else
    warn "Could not pull the ops image (a11studio-prod-ops). The deploy continues, but"
    warn "opscli-prod.sh will run the previous ops image (or none) until a pull succeeds."
    warn "Check that the GHCR package is readable by the deploy token: docs/deploy-ghcr.md"
  fi
else
  warn "Step 2/6 — GHCR login and image pull skipped (--skip-pull)."
fi
echo ""

# ── Step 3: Start infrastructure (postgres + redis) ───────────────────────────
info "Step 3/6 — Ensuring postgres and redis are up …"
$COMPOSE up -d postgres redis

info "Waiting for postgres to be healthy …"
RETRIES=20
until $COMPOSE exec -T postgres pg_isready -U "${DB_USERNAME:-admin}" -d "${DB_NAME:-a11studiodb}" >/dev/null 2>&1; do
  RETRIES=$((RETRIES - 1))
  if [[ $RETRIES -le 0 ]]; then
    error "Postgres did not become healthy in time — aborting."
    exit 1
  fi
  sleep 3
done
success "Postgres healthy."
echo ""

# ── Step 4: Migrations ────────────────────────────────────────────────────────
if [[ "$SKIP_MIGRATE" == false ]]; then
  info "Step 4/6 — Running DB migrations …"
  $COMPOSE run --rm \
    -e DB_HOST=postgres \
    -e DB_PORT=5432 \
    api sh -c "cd packages/database && node dist/src/bin/cli.js migrate"
  success "Migrations complete."
else
  warn "Step 4/6 — Migrations skipped (--skip-migrate)."
fi
echo ""

# ── Step 5: Recreate application services ────────────────────────────────────
info "Step 5/6 — Starting / recreating application services …"

# api and web take public traffic, so they are swapped blue/green instead of recreated: a plain
# `up -d` stops every replica before starting new ones, which served 1–2 minutes of nginx 502s on
# each deploy. See lib/rollout.sh for the steps (start new next to old, wait healthy, wait out
# nginx's DNS cache, retire old; an unhealthy release is rolled back with the old ones untouched).
# shellcheck source=lib/rollout.sh
source "$SCRIPT_DIR/lib/rollout.sh"
rollout_lock

# api first: new web replicas then start against an api that already runs the new release.
rollout api "$(env_or_dotenv API_REPLICAS 2)"
rollout web "$(env_or_dotenv WEB_REPLICAS 2)"

# Everything else (worker, nginx, alloy, …) keeps the plain recreate-on-change behaviour: none of
# it takes public traffic except nginx, whose config changes are applied by the reload below and
# whose image is pinned. `config --services` honours profiles, so certbot/ops/pgadmin stay off.
# --no-deps: api/web are already rolled out, and must not be recreated through a dependency.
mapfile -t OTHER_SERVICES < <($COMPOSE config --services | grep -vxE 'api|web')
$COMPOSE up -d --remove-orphans --no-deps "${OTHER_SERVICES[@]}"

# nginx config and TLS certs are bind-mounted from the host (NOT baked into the image). Step 1b
# copies them in place (never rm -rf / recreate the bind-mounted dir), so a graceful reload
# picks them up without restarting the container. Always validate and reload, even when the
# files are byte-identical: a previous deploy may have left a failed config on disk.
if ! $COMPOSE exec -T nginx nginx -t </dev/null; then
  error "nginx config failed validation — restoring the previous config."
  if [[ -d nginx.prev ]]; then
    cp -r nginx.prev/. nginx/
    $COMPOSE exec -T nginx nginx -s reload </dev/null || true
  fi
  exit 1
fi
$COMPOSE exec -T nginx nginx -s reload </dev/null
success "nginx config validated and reloaded."
echo ""

# ── Step 6: Invalidate cached asset URLs ─────────────────────────────────────
# `HelpersService.getAsset` memoises path→url in Redis for the lifetime of the
# signed URL. A release that changes how those URLs are built — or one deployed
# while the cache still holds presigned S3 links instead of stable CloudFront
# ones — keeps serving the old value until it expires, which breaks `og:image`
# and JSON-LD `contentUrl` for crawlers that cache the first card they fetch.
# Runs *after* the new containers are live so the repopulated values come from
# the new code. Never fatal: a cold cache costs one signing round-trip, so a
# flush failure must not fail an otherwise good deploy.
info "Step 6/6 — Flushing cached user asset URLs (users/*) …"
# `</dev/null` on every exec: `compose exec -T` inherits stdin, and this script runs over
# SSH from CI — an exec that reads stdin can swallow whatever the session sends next.
if CACHED=$($COMPOSE exec -T redis sh -c 'redis-cli --scan --pattern "users/*" | wc -l' </dev/null 2>/dev/null); then
  CACHED=$(echo "$CACHED" | tr -cd '0-9')
  if [[ "${CACHED:-0}" -gt 0 ]]; then
    $COMPOSE exec -T redis sh -c 'redis-cli --scan --pattern "users/*" | xargs -r redis-cli del' </dev/null >/dev/null
    success "Flushed ${CACHED} cached asset URL(s)."
  else
    info "No cached asset URLs to flush."
  fi
else
  warn "Could not reach redis to flush users/* — verify og:image / JSON-LD contentUrl manually."
fi
echo ""
info "Container status:"
$COMPOSE ps --format "table {{.Service}}\t{{.Status}}\t{{.Ports}}"
echo ""

# ── Health smoke-test ─────────────────────────────────────────────────────────
info "Smoke testing the public vhosts (retrying up to 120s while new replicas warm up) …"
# Probe the real hostnames over TLS on the droplet. A plain request to 127.0.0.1 has no matching
# server_name, so nginx answers 444 (000 here) and the test could never pass.
# A single check right after recreation races the replicas' healthcheck start_period (45s), so
# poll until both answer 200 or time out.
probe() { curl -s -o /dev/null --max-time 10 -w "%{http_code}" "$@" || true; }
WEB_STATUS=""; API_STATUS=""
for _ in $(seq 1 24); do
  WEB_STATUS=$(probe --resolve a11studio.com:443:127.0.0.1 https://a11studio.com/)
  API_STATUS=$(probe --resolve api.a11studio.com:443:127.0.0.1 https://api.a11studio.com/api/v1/categories)
  if [[ "$WEB_STATUS" == "200" && "$API_STATUS" == "200" ]]; then
    break
  fi
  sleep 5
done

if [[ "$WEB_STATUS" == "200" ]]; then
  success "Web  → HTTP $WEB_STATUS"
else
  warn    "Web  → HTTP $WEB_STATUS (expected 200)"
fi

if [[ "$API_STATUS" == "200" ]]; then
  success "API  → HTTP $API_STATUS"
else
  warn    "API  → HTTP $API_STATUS (expected 200)"
fi

# ── Cleanup ──────────────────────────────────────────────────────────────────
# Every deploy pulls three new sha-<commit> images, and `prune -f` only removes untagged ones,
# so old builds piled up on disk. `-a` also removes tagged images that no container uses (the
# running stack is never touched). The 48h window keeps last deploy's images so a rollback
# needs no GHCR pull. Only prune after a healthy smoke test, and never fail the deploy over it.
# Volumes are deliberately not pruned: a stopped stack's data lives there.
info "Cleaning up unused images …"
if [[ "$WEB_STATUS" == "200" && "$API_STATUS" == "200" ]]; then
  docker image prune -a -f --filter "until=48h" >/dev/null || warn "Image prune failed (ignored)."
  docker builder prune -f --filter "until=48h" >/dev/null || warn "Build cache prune failed (ignored)."
  success "Cleanup done."
else
  docker image prune -f >/dev/null || true
  warn "Smoke test not healthy — kept tagged images for rollback."
fi

echo ""
success "Deploy complete."

exit 0
}
