#!/usr/bin/env bash
# =============================================================================
# lib/rollout.sh — zero-downtime (blue/green) replacement of a compose service's containers.
#
# Sourced, not run: by deploy-app.sh (step 5) and restart-prod.sh. The caller must define
# COMPOSE (the `docker compose … -f …` command), REPO_ROOT, and the info/success/error helpers.
#
# Only for services that are scaled behind nginx through Docker DNS (api, web): no
# container_name, a healthcheck, and nginx resolving the service name per request.
# =============================================================================

# Why: api and web take public traffic. A plain `up -d` stops every replica of a service before
# starting the new ones: api.a11studio.com went dark until the new api was healthy (up to its 45s
# start_period), then a11studio.com went dark while web restarted, so each deploy served 1–2
# minutes of nginx 502s.
#
# rollout <service> <replicas>:
#   1. Start <replicas> new containers next to the running ones (`--scale old+N --no-recreate`),
#      from the image already on the host (`--pull never`: deploy-app.sh pulled it in step 2, and
#      restart-prod.sh must never pick up a newer `:main` that has not been migrated).
#   2. Wait until every new container's healthcheck passes. If one fails, or the script is
#      interrupted, remove the new ones and abort; the old containers were never stopped.
#      Caveat: Docker DNS lists a container as soon as it starts, not once it is healthy, so
#      while it boots nginx already sends it some requests (a refused connect is retried on
#      another replica). A release that accepts connections but answers errors serves part of
#      the traffic until it is rolled back.
#   3. Wait out nginx's resolver cache (`resolver 127.0.0.11 valid=2s` in nginx/pro). nginx
#      resolves `api` / `web` per request and keeps the answer for 2s; stopping the old containers
#      before it has re-resolved would leave it holding only dead addresses, which is a 502.
#   4. Stop and remove the old containers. Docker drops them from DNS; until nginx's cache expires
#      it may still pick an old address, gets a connect error and retries the next one
#      (proxy_next_upstream, nginx/pro/snippets/proxy.conf).
#
# Containers are selected by compose labels with oneoff=False, so a `compose run api …` container
# (dbcli-prod.sh migrate, opscli) is never counted, stopped or removed by a rollout.
ROLLOUT_HEALTH_TIMEOUT=${ROLLOUT_HEALTH_TIMEOUT:-240}
NGINX_DNS_TTL_WAIT=4   # > nginx's resolver valid=2s
ROLLOUT_LOCK_FILE=${ROLLOUT_LOCK_FILE:-/tmp/a11studio-rollout.lock}

# rollout_lock: one rollout at a time on this host. deploy-app.sh and restart-prod.sh both take it,
# so a manual restart during a CI deploy waits instead of racing over the same containers.
rollout_lock() {
  if ! command -v flock >/dev/null 2>&1; then
    warn "flock not found — running without the rollout lock."
    return 0
  fi
  exec 9>"$ROLLOUT_LOCK_FILE"
  if ! flock -n 9; then
    info "Another deploy/restart holds the rollout lock — waiting (up to 15 min) …"
    flock -w 900 9 || { error "Timed out waiting for the rollout lock ($ROLLOUT_LOCK_FILE)."; exit 1; }
  fi
}

container_health() {
  docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$1" 2>/dev/null || echo missing
}

# service_containers <svc> [docker ps flags…]: the service's own replicas, never one-off containers.
service_containers() {
  local svc=$1; shift
  if [[ -z "${ROLLOUT_PROJECT:-}" ]]; then
    ROLLOUT_PROJECT=$($COMPOSE config 2>/dev/null | sed -n 's/^name: *//p' | head -n 1)
    [[ -n "$ROLLOUT_PROJECT" ]] || { error "Could not resolve the compose project name."; exit 1; }
  fi
  docker ps -q --no-trunc "$@" \
    --filter "label=com.docker.compose.project=$ROLLOUT_PROJECT" \
    --filter "label=com.docker.compose.service=$svc" \
    --filter "label=com.docker.compose.oneoff=False"
}

# While a rollout is between "new containers started" and "new containers healthy", any exit
# (failed command under set -e, Ctrl-C, SSH drop) removes the new containers, so the service is
# never left scaled to old+N with an unverified release in DNS.
ROLLOUT_PENDING_SVC=""
ROLLOUT_KEEP_IDS=()
rollout_cleanup() {
  [[ -n "$ROLLOUT_PENDING_SVC" ]] || return 0
  local id strays=()
  for id in $(service_containers "$ROLLOUT_PENDING_SVC" -a); do
    [[ " ${ROLLOUT_KEEP_IDS[*]-} " == *" $id "* ]] || strays+=("$id")
  done
  if [[ ${#strays[@]} -gt 0 ]]; then
    error "  $ROLLOUT_PENDING_SVC: rollout interrupted — removing ${#strays[@]} unverified new container(s)."
    docker rm -f "${strays[@]}" >/dev/null 2>&1 || true
  fi
  ROLLOUT_PENDING_SVC=""
}

rollout() {
  local svc=$1 replicas=$2
  local id old_running=() old_all=() new_ids=() stopped=()

  # Resolve once in this shell (service_containers otherwise re-resolves in every subshell).
  if [[ -z "${ROLLOUT_PROJECT:-}" ]]; then
    ROLLOUT_PROJECT=$($COMPOSE config 2>/dev/null | sed -n 's/^name: *//p' | head -n 1)
  fi

  if [[ ! "$replicas" =~ ^[1-9][0-9]*$ ]]; then
    error "  $svc: replica count '$replicas' is not a positive integer — aborting (nothing changed)."
    exit 1
  fi

  mapfile -t old_running < <(service_containers "$svc")
  mapfile -t old_all < <(service_containers "$svc" -a)

  # Exited/dead leftovers would be counted by --scale and restarted by --no-recreate on the old
  # image. They serve nothing, so drop them first.
  for id in "${old_all[@]}"; do
    [[ " ${old_running[*]-} " == *" $id "* ]] || stopped+=("$id")
  done
  if [[ ${#stopped[@]} -gt 0 ]]; then
    docker rm -f "${stopped[@]}" >/dev/null
  fi

  ROLLOUT_PENDING_SVC=$svc
  ROLLOUT_KEEP_IDS=("${old_running[@]}")
  trap rollout_cleanup EXIT
  trap 'exit 130' INT TERM HUP

  info "  $svc: ${#old_running[@]} running → starting $replicas new replica(s) alongside …"
  $COMPOSE up -d --no-deps --no-recreate --pull never \
    --scale "$svc=$(( ${#old_running[@]} + replicas ))" "$svc"

  # -a: a new replica that already crashed must still be health-checked (and rolled back).
  for id in $(service_containers "$svc" -a); do
    [[ " ${old_running[*]-} " == *" $id "* ]] || new_ids+=("$id")
  done
  if [[ ${#new_ids[@]} -eq 0 ]]; then
    error "  $svc: no new containers were created — aborting (old replicas left running)."
    exit 1
  fi

  local waited=0 status all_healthy
  while true; do
    all_healthy=true
    for id in "${new_ids[@]}"; do
      status=$(container_health "$id")
      case "$status" in
        healthy) ;;
        unhealthy|exited|dead|missing)
          all_healthy=false; waited=$ROLLOUT_HEALTH_TIMEOUT ;;
        *) all_healthy=false ;;
      esac
    done
    [[ "$all_healthy" == true ]] && break
    if (( waited >= ROLLOUT_HEALTH_TIMEOUT )); then
      error "  $svc: new replicas did not become healthy — rolling back (old replicas keep serving)."
      for id in "${new_ids[@]}"; do
        error "  --- $(docker inspect -f '{{.Name}}' "$id" 2>/dev/null) ($(container_health "$id")), last log lines:"
        docker logs --tail 40 "$id" 2>&1 | sed 's/^/      /' >&2 || true
      done
      exit 1   # rollout_cleanup (EXIT trap) removes the new containers
    fi
    sleep 3
    waited=$(( waited + 3 ))
  done
  success "  $svc: ${#new_ids[@]} new replica(s) healthy."

  # From here the new replicas are the service: never roll them back.
  ROLLOUT_PENDING_SVC=""
  trap - EXIT INT TERM HUP

  if [[ ${#old_running[@]} -gt 0 ]]; then
    info "  $svc: waiting ${NGINX_DNS_TTL_WAIT}s for nginx to re-resolve, then retiring the old replicas …"
    sleep "$NGINX_DNS_TTL_WAIT"
    docker stop -t 30 "${old_running[@]}" >/dev/null
    docker rm "${old_running[@]}" >/dev/null
  fi
  success "  $svc: rolled out."
}

# env_or_dotenv NAME DEFAULT: a variable as compose interpolates it (shell first, then .env).
# Used for API_REPLICAS / WEB_REPLICAS, so a rollout never quietly changes the replica count.
# Accepts `NAME=3`, `export NAME=3`, quotes and a trailing ` # comment`, as compose does.
env_or_dotenv() {
  local name=$1 default=$2 value="${!1:-}"
  if [[ -z "$value" ]]; then
    value=$(grep -E "^(export[[:space:]]+)?${name}=" "$REPO_ROOT/.env" | tail -n 1 \
      | sed -E "s/^(export[[:space:]]+)?${name}=//; s/[[:space:]]+#.*$//; s/[\"' \r]//g" || true)
  fi
  echo "${value:-$default}"
}
