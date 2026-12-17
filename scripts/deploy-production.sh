#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

repo=ghcr.io/ivakalol/spendime
local_repo=spendime-local-release
release_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
project_dir=${SPENDIME_PROJECT_DIR:-/home/ivko/GitHub/spendime}
state_dir=${SPENDIME_STATE_DIR:-/home/ivko/.local/state/spendime-deploy}

fail() { printf '%s\n' "$*" >&2; exit 1; }

case "${1:-}" in
  deploy)
    [[ $# == 2 && $2 =~ ^ghcr\.io/ivakalol/spendime@sha256:[0-9a-f]{64}$ ]] ||
      fail 'Usage: deploy-production.sh deploy ghcr.io/ivakalol/spendime@sha256:<digest>'
    target=$2
    ;;
  rollback)
    [[ $# == 1 ]] || fail 'Usage: deploy-production.sh rollback'
    ;;
  *) fail 'Usage: deploy-production.sh {deploy <digest-reference>|rollback}' ;;
esac
[[ -r "$project_dir/.env" ]] || fail "Production .env is missing in $project_dir"
mkdir -p -- "$state_dir"
exec 9>"$state_dir/lock"
flock -n 9 || fail 'Another Spendime deployment or rollback holds the lock.'

compose() {
  docker compose --project-directory "$project_dir" \
    --env-file "$project_dir/.env" -f "$release_dir/docker-compose.yml" \
    -f "$release_dir/docker-compose.production.yml" "$@"
}

set_images() {
  export SPENDIME_APP_IMAGE="$1" SPENDIME_WORKER_IMAGE="$2"
}

set_images "${target:-$local_repo:placeholder}" "${target:-$local_repo:placeholder}"
expected_volume=$(compose config --format json | jq -er '
  select(all(.services[]; has("build") | not))
  | .volumes.postgres_data | select(.external) | .name')
db_container=$(compose ps --quiet postgres)
[[ $db_container =~ ^[0-9a-f]{12,64}$ ]] || fail 'Expected one running Spendime PostgreSQL container.'
db_mount=$(docker inspect --format '{{range .Mounts}}{{if eq .Destination "/var/lib/postgresql/data"}}{{.Type}}:{{.Name}}{{end}}{{end}}' "$db_container")
[[ $db_mount == "volume:$expected_volume" ]] ||
  fail "Live PostgreSQL mount does not match configured volume $expected_volume."
[[ $(docker inspect --format '{{.State.Health.Status}}' "$db_container") == healthy ]] ||
  fail 'Existing Spendime PostgreSQL is not healthy.'

pending="$state_dir/pending"
previous="$state_dir/previous"
if [[ -f $pending && $1 == deploy ]]; then
  fail 'An interrupted rollout needs recovery. Run deploy-production.sh rollback first.'
fi

read_pair() {
  mapfile -t pair < "$1" || return 1
  [[ ${#pair[@]} == 2 &&
     ${pair[0]} =~ ^spendime-local-release:sha-[0-9a-f]{64}$ &&
     ${pair[1]} =~ ^spendime-local-release:sha-[0-9a-f]{64}$ ]]
}

pin_service_image() {
  local container id ref
  container=$(compose ps --all --quiet "$1") || return 1
  [[ $container =~ ^[0-9a-f]{12,64}$ ]] || return 1
  id=$(docker inspect --format '{{.Image}}' "$container") || return 1
  [[ $id =~ ^sha256:[0-9a-f]{64}$ ]] || return 1
  ref="$local_repo:sha-${id#sha256:}"
  docker image tag "$id" "$ref" || return 1
  printf '%s\n' "$ref"
}

verify_worker() {
  local container status
  container=$(compose ps --all --quiet banking-worker) || return 1
  [[ $container =~ ^[0-9a-f]{12,64}$ ]] || return 1
  status=$(docker inspect --format '{{.State.Status}}:{{.State.ExitCode}}:{{.RestartCount}}' "$container") || return 1
  [[ $status == running:0:0 || $status == exited:0:0 ]]
}

verify_app() {
  local container health
  container=$(compose ps --quiet app) || return 1
  [[ $container =~ ^[0-9a-f]{12,64}$ ]] || return 1
  health=$(docker inspect --format '{{.State.Health.Status}}' "$container") || return 1
  [[ $health == healthy ]]
}

start_release() {
  set_images "$1" "$2"
  compose up --detach --no-deps --no-build --pull never --wait --wait-timeout 150 app &&
    compose up --detach --no-deps --no-build --pull never banking-worker &&
    sleep 10 &&
    verify_worker &&
    verify_app
}

cleanup_images() {
  local refs ref id users keep
  local -a retained=("$@") pair
  if [[ -f $previous ]]; then
    read_pair "$previous" || return 1
    retained+=("${pair[@]}")
  fi
  refs=$(docker image ls --digests --format '{{.Repository}}@{{.Digest}}' "$repo" && \
    docker image ls --format '{{.Repository}}:{{.Tag}}' "$local_repo") || return 1
  while IFS= read -r ref; do
    [[ $ref =~ ^ghcr\.io/ivakalol/spendime@sha256:[0-9a-f]{64}$ ||
       $ref =~ ^spendime-local-release:sha-[0-9a-f]{64}$ ]] || continue
    for keep in "${retained[@]}"; do
      [[ $ref != "$keep" ]] || continue 2
    done
    id=$(docker image inspect --format '{{.Id}}' "$ref") || continue
    users=$(docker ps --all --quiet --filter "ancestor=$id") || return 1
    [[ -z $users ]] || continue
    docker image rm --no-prune "$ref" ||
      printf 'Could not remove unused Spendime reference %s\n' "$ref" >&2
  done <<< "$refs"
}

if [[ $1 == rollback && -f $pending ]]; then
  read_pair "$pending" || fail 'Invalid interrupted rollout state.'
  start_release "${pair[@]}" || fail 'Recovery failed. The interruption checkpoint is retained.'
  rm -- "$pending"
  cleanup_images "${pair[@]}" || printf 'Spendime image cleanup could not complete.\n' >&2
  compose ps --all
  exit 0
fi

if [[ $1 == deploy ]]; then
  docker_pull=(docker)
  if [[ -n ${SPENDIME_REGISTRY_CONFIG:-} ]]; then
    docker_pull+=(--config "$SPENDIME_REGISTRY_CONFIG")
  fi
  "${docker_pull[@]}" image pull --platform linux/arm64 "$target"
  next_app=$target
  next_worker=$target
  if ! compose run --rm --no-deps --pull never -T app node dist/src/server/check-database.js; then
    cleanup_images || printf 'Spendime image cleanup could not complete.\n' >&2
    fail 'Candidate database preflight failed. Review pending migrations before deploying.'
  fi
else
  [[ -f $previous ]] && read_pair "$previous" || fail 'No valid previous release is recorded.'
  next_app=${pair[0]}
  next_worker=${pair[1]}
  docker image inspect "$next_app" "$next_worker" >/dev/null ||
    fail 'A rollback image is missing from the local Docker store.'
fi

current_app=$(pin_service_image app) || fail 'Expected one existing Spendime app container.'
current_worker=$(pin_service_image banking-worker) || fail 'Expected one existing Spendime worker container.'
next_app_id=$(docker image inspect --format '{{.Id}}' "$next_app")
next_worker_id=$(docker image inspect --format '{{.Id}}' "$next_worker")

# Record the actual live images before touching either service. Rename on the same
# filesystem so a killed process always leaves a complete recovery checkpoint.
printf '%s\n' "$current_app" "$current_worker" > "$state_dir/checkpoint.tmp"
mv -f -- "$state_dir/checkpoint.tmp" "$pending"
if start_release "$next_app" "$next_worker"; then
  if [[ $current_app != "$local_repo:sha-${next_app_id#sha256:}" ||
        $current_worker != "$local_repo:sha-${next_worker_id#sha256:}" ]]; then
    mv -f -- "$pending" "$previous"
  else
    rm -- "$pending"
  fi
  cleanup_images "$next_app" "$next_worker" || printf 'Spendime image cleanup could not complete.\n' >&2
  compose ps --all
else
  compose ps --all || true
  printf 'Release verification failed. Restoring the pre-deployment images.\n' >&2
  if start_release "$current_app" "$current_worker"; then
    rm -- "$pending"
    cleanup_images "$current_app" "$current_worker" || printf 'Spendime image cleanup could not complete.\n' >&2
    fail 'Deployment failed and the previous containers were restored.'
  fi
  fail 'Automatic recovery failed. Inspect the services and run deploy-production.sh rollback.'
fi
