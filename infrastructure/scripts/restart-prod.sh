#!/usr/bin/env bash
# =============================================================================
# restart-prod.sh — restart production services without taking the site down
#
# Usage (on the prod droplet, from anywhere in the repo):
#   ./infrastructure/scripts/restart-prod.sh --services=web,api
#   ./infrastructure/scripts/restart-prod.sh restart --services=api,nginx,worker
#
# What each service gets:
#   api, web   Blue/green swap (lib/rollout.sh): new containers start next to the old ones, take
#              traffic once healthy, then the old ones are retired. Zero downtime. A replica that
#              fails its healthcheck is removed and the old ones keep serving.
#   nginx      `nginx -t`, then a graceful `nginx -s reload` (open connections finish on the old
#              workers). The container is not restarted.
#   worker,    Recreated in place (`up -d --force-recreate`). They take no inbound traffic, so
#   alloy, …   nothing user-facing goes down; BullMQ jobs wait in Redis and resume.
#   postgres,  Refused: there is no second instance to fail over to, so a restart is downtime.
#   redis      Do it deliberately with `docker compose … restart <service>`.
#
# New containers use the image already on the host (`--pull never`, overriding the services'
# `pull_policy: always`) and the current .env / compose file, so this is also how to apply an .env
# change. It never pulls: a newer `:main` may not be migrated yet, and the deploy's GHCR token has
# expired by then. Deploys go through deploy-app.sh. Waits if a deploy is running (rollout lock).
# =============================================================================

set -euo pipefail

RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'; CYAN='\033[0;36m'; NC='\033[0m'
info()    { echo -e "${CYAN}[restart]${NC} $*"; }
success() { echo -e "${GREEN}[restart]${NC} $*"; }
warn()    { echo -e "${YELLOW}[restart]${NC} $*"; }
error()   { echo -e "${RED}[restart]${NC} $*" >&2; }

usage() { error "Usage: $0 [restart] --services=web,api[,nginx,worker,…]"; exit 1; }

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
COMPOSE_FILE="$REPO_ROOT/infrastructure/docker/compose.prod.yaml"
COMPOSE="docker compose --project-directory $REPO_ROOT -f $COMPOSE_FILE"

# ── Arguments ────────────────────────────────────────────────────────────────
SERVICES_ARG=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    restart)      shift ;;
    --services=*) SERVICES_ARG="${1#--services=}"; shift ;;
    --services)   SERVICES_ARG="${2:-}"; shift 2 || usage ;;
    -h|--help)    usage ;;
    *)            error "Unknown argument: $1"; usage ;;
  esac
done
[[ -n "$SERVICES_ARG" ]] || usage

if [[ ! -f "$REPO_ROOT/.env" ]]; then
  error ".env not found at $REPO_ROOT/.env — aborting."
  exit 1
fi
cd "$REPO_ROOT"

# shellcheck source=lib/rollout.sh
source "$SCRIPT_DIR/lib/rollout.sh"

# ── Validate every name before touching anything ─────────────────────────────
mapfile -t KNOWN < <($COMPOSE config --services)
IFS=',' read -ra REQUESTED <<< "$SERVICES_ARG"
WANT=()
for svc in "${REQUESTED[@]}"; do
  svc="${svc// /}"
  [[ -z "$svc" ]] && continue
  case "$svc" in
    postgres|redis)
      error "$svc cannot be restarted without downtime (single instance) — refusing."
      error "If you mean it: docker compose --project-directory . -f infrastructure/docker/compose.prod.yaml restart $svc"
      exit 1 ;;
  esac
  if [[ " ${KNOWN[*]} " != *" $svc "* ]]; then
    error "Unknown service '$svc'. Known: ${KNOWN[*]}"
    exit 1
  fi
  [[ " ${WANT[*]-} " == *" $svc "* ]] || WANT+=("$svc")
done
[[ ${#WANT[@]} -gt 0 ]] || usage

wants() { [[ " ${WANT[*]} " == *" $1 "* ]]; }

# ── Restart ──────────────────────────────────────────────────────────────────
rollout_lock
# api before web, so new web replicas come up against a freshly started api.
if wants api; then
  info "api — blue/green swap …"
  rollout api "$(env_or_dotenv API_REPLICAS 2)"
fi
if wants web; then
  info "web — blue/green swap …"
  rollout web "$(env_or_dotenv WEB_REPLICAS 2)"
fi

for svc in "${WANT[@]}"; do
  case "$svc" in
    api|web) ;;
    nginx)
      info "nginx — validating and reloading config …"
      $COMPOSE exec -T nginx nginx -t </dev/null
      $COMPOSE exec -T nginx nginx -s reload </dev/null
      success "nginx reloaded."
      ;;
    *)
      info "$svc — recreating in place (takes no inbound traffic) …"
      $COMPOSE up -d --no-deps --force-recreate --pull never "$svc"
      success "$svc recreated."
      ;;
  esac
done

echo ""
$COMPOSE ps --format "table {{.Service}}\t{{.Name}}\t{{.Status}}" "${WANT[@]}"
success "Done: ${WANT[*]}"
