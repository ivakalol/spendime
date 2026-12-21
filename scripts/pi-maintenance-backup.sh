#!/usr/bin/env bash
set -euo pipefail
umask 077

backup_root=/var/backups/pi-maintenance
minimum_free=$((4 * 1024 * 1024 * 1024))
keep_local=7
prune_marker="$backup_root/.allow-scheduled-prune"
backup_files=(spendime.dump postgres-globals.sql host-config.tar.gz
  home-assistant-config.tar.gz home-assistant.sqlite.gz SHA256SUMS)

if [[ ${1:-} == report ]]; then
  df -h /
  free -h
  docker system df
  available=$(df -B1 --output=avail / | tail -n 1)
  if (( available < minimum_free )); then
    printf 'Disk space below 4 GiB on the Pi root filesystem.\n' >&2
    exit 1
  fi
  exit 0
fi

if [[ ( ${1:-} != backup && ${1:-} != retention-plan ) || $EUID != 0 ]]; then
  printf 'Usage: %s {report|retention-plan|backup}. Run retention-plan and backup as root.\n' "$0" >&2
  exit 2
fi

install -d -m 0700 "$backup_root"
exec 9>"$backup_root/.lock"
flock -n 9

completed_backups() {
  local path
  for path in "$backup_root"/*; do
    [[ ${path##*/} =~ ^[0-9]{8}T[0-9]{6}Z$ && -d $path && ! -L $path &&
       -f $path/SHA256SUMS && ! -e $path/.keep ]] || continue
    printf '%s\n' "$path"
  done | LC_ALL=C sort -r
}

mapfile -t completed < <(completed_backups)
if [[ $1 == retention-plan ]]; then
  printf 'Unpinned completed backups: %s. Keep newest: %s.\n' "${#completed[@]}" "$keep_local"
  if [[ -f $prune_marker && ! -L $prune_marker ]]; then
    printf 'Scheduled rotation enabled.\n'
  else
    printf 'Scheduled rotation awaits approval.\n'
  fi
  for path in "${completed[@]:keep_local}"; do
    printf 'Eligible after the next verified backup: %s\n' "$path"
  done
  exit 0
fi

if (( ${#completed[@]} > keep_local )); then
  printf 'Local backup cap exceeded. Inspect the retention plan before creating another set.\n' >&2
  exit 1
fi
if [[ ! -f $prune_marker || -L $prune_marker ]]; then
  if (( ${#completed[@]} >= keep_local )); then
    printf 'Local backup cap reached. Rotation requires approval or off-Pi evacuation.\n' >&2
    exit 1
  fi
fi

postgres=$(docker ps -q \
  --filter label=com.docker.compose.project=spendime \
  --filter label=com.docker.compose.service=postgres)
[[ $postgres =~ ^[0-9a-f]{12,64}$ ]]
[[ $(docker inspect --format '{{.State.Health.Status}}' "$postgres") == healthy ]]

ha_config=$(docker inspect --format '{{range .Mounts}}{{if eq .Destination "/config"}}{{.Source}}{{end}}{{end}}' homeassistant)
[[ $ha_config == /home/ivko/homeassistant/* && -d $ha_config ]]
recorder="$ha_config/home-assistant_v2.db"
[[ -s $recorder ]]
postgres_bytes=$(docker exec "$postgres" sh -ec \
  'PGPASSWORD="$POSTGRES_PASSWORD" exec psql -X -w -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "select pg_database_size(current_database())"')
ha_bytes=$(du -sb -- "$ha_config" | cut -f1)
available=$(df -B1 --output=avail "$backup_root" | tail -n 1)
[[ $postgres_bytes =~ ^[0-9]+$ ]]
if (( available < minimum_free + postgres_bytes + ha_bytes + $(stat -c %s -- "$recorder") )); then
  printf 'Insufficient space for a backup while preserving 4 GiB of free space.\n' >&2
  exit 1
fi

stamp=$(date -u +%Y%m%dT%H%M%SZ)
destination="$backup_root/$stamp"
[[ ! -e $destination ]]
work=$(mktemp -d "$backup_root/.incomplete.XXXXXX")
trap 'rm -f -- "$work"/{spendime.dump,postgres-globals.sql,host-config.tar.gz,home-assistant-config.tar.gz,home-assistant.sqlite,home-assistant.sqlite.gz,SHA256SUMS}; rmdir -- "$work"' EXIT

docker exec "$postgres" sh -ec \
  'PGPASSWORD="$POSTGRES_PASSWORD" exec pg_dump -w -Fc -U "$POSTGRES_USER" -d "$POSTGRES_DB"' \
  > "$work/spendime.dump"
docker exec "$postgres" sh -ec \
  'PGPASSWORD="$POSTGRES_PASSWORD" exec pg_dumpall -w --globals-only --no-role-passwords -U "$POSTGRES_USER" -l "$POSTGRES_DB"' \
  > "$work/postgres-globals.sql"
test -s "$work/spendime.dump"
test -s "$work/postgres-globals.sql"
docker exec -i "$postgres" pg_restore --file=/dev/null < "$work/spendime.dump"

host_config=(
  home/ivko/GitHub/spendime/.env
  home/ivko/GitHub/spendime/docker-compose.yml
)
for path in \
  home/ivko/GitHub/instant-paste/.env \
  home/ivko/.config/spendime home/ivko/.pm2/dump.pm2 \
  home/ivko/.cloudflared etc/cloudflared \
  etc/systemd/system/cloudflared.service etc/systemd/system/cloudflared.service.d \
  etc/systemd/system/pm2-ivko.service etc/logrotate.d/instant-paste-pm2 \
  etc/systemd/system/spendime-bank-sync.service \
  etc/systemd/system/spendime-bank-sync.service.d \
  etc/systemd/system/spendime-bank-sync.timer \
  etc/systemd/system/pi-maintenance-backup.service \
  etc/systemd/system/pi-maintenance-backup.timer \
  etc/systemd/system/pi-maintenance-disk.service \
  etc/systemd/system/pi-maintenance-disk.timer \
  usr/local/sbin/pi-maintenance-backup \
  boot/firmware/cmdline.txt boot/firmware/config.txt; do
  [[ ! -e /$path ]] || host_config+=("$path")
done
tar -C / -czf "$work/host-config.tar.gz" "${host_config[@]}"

tar -C "$ha_config" \
  --exclude='./backups' --exclude='./home-assistant.log*' \
  --exclude='./home-assistant_v2.db' --exclude='./home-assistant_v2.db-wal' \
  --exclude='./home-assistant_v2.db-shm' -czf "$work/home-assistant-config.tar.gz" .
timeout 180 python3 - "$recorder" "$work/home-assistant.sqlite" <<'PY'
import pathlib
import sqlite3
import sys

source_path, destination_path = sys.argv[1:]
with sqlite3.connect(pathlib.Path(source_path).as_uri() + '?mode=ro', uri=True) as source:
    with sqlite3.connect(destination_path) as destination:
        source.backup(destination, pages=256, sleep=0.1)
        if destination.execute('PRAGMA quick_check').fetchall() != [('ok',)]:
            raise SystemExit('Home Assistant recorder snapshot failed quick_check')
PY
gzip -1 "$work/home-assistant.sqlite"
tar -tzf "$work/host-config.tar.gz" >/dev/null
tar -tzf "$work/home-assistant-config.tar.gz" >/dev/null
gzip -t "$work/home-assistant.sqlite.gz"
(
  cd "$work"
  sha256sum spendime.dump postgres-globals.sql host-config.tar.gz \
    home-assistant-config.tar.gz home-assistant.sqlite.gz > SHA256SUMS
  sha256sum -c SHA256SUMS
)
mv -T -- "$work" "$destination"
trap - EXIT
printf 'Verified backup: %s\n' "$destination"

if [[ -f $prune_marker && ! -L $prune_marker ]]; then
  mapfile -t completed < <(completed_backups)
  for path in "${completed[@]:keep_local}"; do
    # Refuse to touch any directory that contains unexpected or linked files.
    expected=()
    for file in "${backup_files[@]}"; do
      [[ -f $path/$file && ! -L $path/$file ]] || exit 1
      expected+=("$path/$file")
    done
    count=$(find "$path" -mindepth 1 -maxdepth 1 -printf '.' | wc -c)
    if (( count != ${#expected[@]} )); then
      printf 'Retention skipped a backup with unexpected contents: %s\n' "$path" >&2
      exit 1
    fi
    (cd "$path" && sha256sum --quiet -c SHA256SUMS)
    rm -- "${expected[@]}"
    rmdir -- "$path"
    printf 'Retired verified local backup: %s\n' "$path"
  done
fi
