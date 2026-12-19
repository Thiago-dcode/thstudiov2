#!/usr/bin/env bash
# =============================================================================
# dbcli-prod.sh — run the @repo/database CLI (migrations) against the PRODUCTION database
#
# Usage (on the prod droplet):
#   ./infrastructure/scripts/dbcli-prod.sh migrate
#   ./infrastructure/scripts/dbcli-prod.sh rollback --all
#   ./infrastructure/scripts/dbcli-prod.sh migrate:refresh
#   ./infrastructure/scripts/dbcli-prod.sh shell        # interactive shell in a running api container
#
# Operational commands (backup and restore, seeds, Stripe, S3, thumbnails, SEO requeue) are in
# opscli: ./infrastructure/scripts/opscli-prod.sh <command>.
#
# Differs from dbcli-dev.sh in three ways that matter on prod:
#   1. compose.prod.yaml, not compose.dev.yaml.
#   2. `run --rm` rather than `exec`, mirroring the migration step in deploy-app.sh.
#      The api service is scaled (several replicas), so `exec api` is ambiguous, and a
#      one-shot container needs no running instance to attach to.
#   3. DB_HOST/DB_PORT are pinned to the compose network the same way deploy-app.sh
#      pins them — the .env values are written for host-side tooling.
#
# Destructive subcommands prompt before running. Set DBCLI_YES=1 to skip the prompt
# in automation.
# =============================================================================

set -euo pipefail

RED='\033[0;31m'; YELLOW='\033[1;33m'; CYAN='\033[0;36m'; NC='\033[0m'
info()  { echo -e "${CYAN}[dbcli]${NC} $*"; }
warn()  { echo -e "${YELLOW}[dbcli]${NC} $*"; }
error() { echo -e "${RED}[dbcli]${NC} $*" >&2; }

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
COMPOSE_FILE="$REPO_ROOT/infrastructure/docker/compose.prod.yaml"
COMPOSE=(docker compose --project-directory "$REPO_ROOT" -f "$COMPOSE_FILE")

if [[ ! -f "$REPO_ROOT/.env" ]]; then
  error ".env not found at $REPO_ROOT/.env — aborting."
  exit 1
fi

cd "$REPO_ROOT"

# ── Interactive shell ────────────────────────────────────────────────────────
if [[ $# -eq 0 || "${1:-}" == "shell" ]]; then
  [[ $# -gt 0 ]] && shift
  # The api runs more than one replica, and deploy-app.sh's blue/green rollout renumbers them
  # (api-3, api-4, …), so `exec --index 1` can name a container that no longer exists. Attach to
  # whichever replica is running first.
  API_CONTAINER=$("${COMPOSE[@]}" ps -q api | head -n 1)
  if [[ -z "$API_CONTAINER" ]]; then
    error "No running api container to attach to."
    exit 1
  fi
  exec docker exec -it -w /workspace "$API_CONTAINER" sh "$@"
fi

# ── Confirmation for destructive subcommands ─────────────────────────────────
case "${1:-}" in
  rollback | db:wipe | migrate:fresh | migrate:reset)
    if [[ "${DBCLI_YES:-0}" != "1" ]]; then
      warn "About to run '$*' against PRODUCTION ($(grep '^DB_NAME=' .env | cut -d= -f2))."
      read -r -p "Type 'continue' to proceed: " reply
      [[ "$reply" == "continue" ]] || { error "Aborted."; exit 1; }
    fi
    ;;
esac

# -it is required for the migrate:refresh password + confirm prompts.
# Skip -t when stdin is not a TTY (CI / pipes) so docker does not fail.
TTY_FLAGS=()
if [[ -t 0 ]]; then
  TTY_FLAGS+=(-it)
fi

info "Running: $*"
"${COMPOSE[@]}" run --rm "${TTY_FLAGS[@]}" \
  -e DB_HOST=postgres \
  -e DB_PORT=5432 \
  api sh -c 'cd /workspace/packages/database && node dist/src/bin/cli.js "$@"' _ "$@"
