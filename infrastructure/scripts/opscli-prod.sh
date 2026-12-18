#!/usr/bin/env bash
# =============================================================================
# opscli-prod.sh — run the @repo/ops CLI (operations) against PRODUCTION
#
# Usage (on the prod droplet):
#   ./infrastructure/scripts/opscli-prod.sh --help
#   ./infrastructure/scripts/opscli-prod.sh db:backup    # dump to S3 now (the worker does it), waits for it
#   ./infrastructure/scripts/opscli-prod.sh db:restore 2026-10-22 --allow-production
#   ./infrastructure/scripts/opscli-prod.sh db:restore latest --allow-production   # most recent backup
#   ./infrastructure/scripts/opscli-prod.sh db:seed
#   ./infrastructure/scripts/opscli-prod.sh db:seed -n admin-user
#   ./infrastructure/scripts/opscli-prod.sh stripe:create-customers
#   ./infrastructure/scripts/opscli-prod.sh s3:fix-image-keys --apply
#   ./infrastructure/scripts/opscli-prod.sh seo:requeue-user <username>
#   ./infrastructure/scripts/opscli-prod.sh media:thumbnails --user=123 --dry-run
#   ./infrastructure/scripts/opscli-prod.sh media:thumbnail --media-id=456 --dry-run
#
# opscli runs in its own image, a11studio-prod-ops (packages/ops/Dockerfile): the compose
# service `ops`, under `profiles: [ops]`, so `up` never starts it. Each run is a one-shot
# `compose run --rm ops <command>`. The image ships pg_restore (for db:restore) and the
# Stripe/S3/media packages, which the api and worker images do not need for this. deploy-app.sh
# step 2 pulls the deployed tag on every deploy (if that pull fails it only warns, and this
# script keeps the previous image: check the deploy log). `compose run` itself pulls only
# when no image is present locally. Migrations are not here: they stay in dbcli-prod.sh.
#
# DB_HOST/DB_PORT/REDIS_URL come from the compose service (the .env values are written for
# host-side tooling).
#
# db:seed prompts before running against production. Set OPSCLI_YES=1 to skip the prompt in
# automation. The destructive commands (db:restore, db:fresh, stripe:clean, s3:clean) ask for
# their password and confirmation inside opscli itself.
# =============================================================================

set -euo pipefail

RED='\033[0;31m'; YELLOW='\033[1;33m'; CYAN='\033[0;36m'; NC='\033[0m'
info()  { echo -e "${CYAN}[opscli]${NC} $*"; }
warn()  { echo -e "${YELLOW}[opscli]${NC} $*"; }
error() { echo -e "${RED}[opscli]${NC} $*" >&2; }

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
COMPOSE_FILE="$REPO_ROOT/infrastructure/docker/compose.prod.yaml"
COMPOSE=(docker compose --project-directory "$REPO_ROOT" -f "$COMPOSE_FILE" --profile ops)

if [[ ! -f "$REPO_ROOT/.env" ]]; then
  error ".env not found at $REPO_ROOT/.env — aborting."
  exit 1
fi

cd "$REPO_ROOT"

# ── Confirmation ─────────────────────────────────────────────────────────────
# `db:seed` creates the ADMIN and SUPPORT accounts from ADMIN_* / SUPPORT_* in .env, and running
# it against a database that already has them is rarely what you meant.
case "${1:-}" in
  db:seed)
    if [[ "${OPSCLI_YES:-0}" != "1" ]]; then
      warn "About to run '$*' against PRODUCTION ($(grep '^DB_NAME=' .env | cut -d= -f2))."
      read -r -p "Type 'continue' to proceed: " reply
      [[ "$reply" == "continue" ]] || { error "Aborted."; exit 1; }
    fi
    ;;
esac

# -it is required for the password + confirm prompts (db:restore, db:fresh, stripe:clean, s3:clean).
# Skip -t when stdin is not a TTY (CI / pipes) so docker does not fail.
TTY_FLAGS=()
if [[ -t 0 ]]; then
  TTY_FLAGS+=(-it)
fi

info "Running: $*"
"${COMPOSE[@]}" run --rm "${TTY_FLAGS[@]}" ops "$@"
