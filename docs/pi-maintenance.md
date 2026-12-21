# Raspberry Pi operations and recovery

The ARM64 Raspberry Pi hosts Spendime and its PostgreSQL 16 container,
Home Assistant Container, and InstantPaste under PM2. Docker, SSH, Tailscale,
Cloudflare Tunnel, and both GitHub Actions runners run as system services.

## Spendime

Production Compose uses the existing project directory
`/home/ivko/GitHub/spendime`. The app serves on host port 3002 and PostgreSQL
uses the `spendime_postgres_data` volume. Use the existing release's versioned
Compose files and [deployment guide](deployment.md) for rollback.
The deployment state under `/home/ivko/.local/state/spendime-deploy` identifies
the app and worker images retained locally. A worker exit status of zero is
expected when the recurring worker is disabled. The existing hourly
`spendime-bank-sync.timer` runs the due-only sync against the live, healthy
app. The installed systemd drop-in skips that invocation if the app is
unavailable. The timer checks again on its regular schedule.

The PostgreSQL container enforces a 512 MiB RAM limit and a 256 MiB soft
reservation. The maintenance change reapplied these live and preserved the
container's prior unlimited swap allowance. The repository's Compose file
already declares the RAM settings. To check the running container:

```bash
docker exec spendime-postgres-1 cat /sys/fs/cgroup/memory.max /sys/fs/cgroup/memory.low
curl -fsS http://127.0.0.1:3002/health
systemctl list-timers spendime-bank-sync.timer
```

The expected cgroup values are `536870912` and `268435456` bytes. Raspberry
Pi OS enables the memory controller through `cgroup_enable=memory` in the
boot command line. Before repairing a missing cap, check memory usage and
Docker support. Use `docker update --memory 512m --memory-reservation 256m
--memory-swap -1 spendime-postgres-1` for the existing container only when
its current usage is safely below the cap and the existing swap policy is
unlimited. Verify its health and cgroup settings after the update.

## InstantPaste and logging

InstantPaste runs as `ivko` under `pm2-ivko.service` from
`/home/ivko/GitHub/instant-paste`. Check the PM2 app and the local HTTP
endpoint after a restart. The host logrotate timer checks
`/etc/logrotate.d/instant-paste-pm2` daily. The policy rotates at 5 MiB
when checked, keeps seven rotations, and has PM2 reopen its logs. It uses
the existing process and avoids interrupting active transfers.
The reopen hook sets `NODE_OPTIONS=--jitless` for the one PM2 CLI invocation
so it can run inside the logrotate service's executable-memory restrictions.
The application process keeps its normal Node settings.

InstantPaste's `Build and Deploy` workflow builds on a hosted runner and
calls `/home/ivko/update-app.sh` through the Pi runner. That script pulls
the Git checkout, installs Node dependencies, and restarts PM2. The live
deployment uses that checkout and PM2 directly.

The proposed pull-only release uses a multistage image with the built
client assets and production Node dependencies. Build and test on
`ubuntu-24.04-arm`. In hosted CI, exercise HTTP, WebSocket connectivity
and a synthetic transfer before publishing the tested image to GHCR.
Tag the commit and deploy the registry digest with job-scoped package
permissions and a production concurrency group.

Stage that image on an unused Pi port first. Keep PM2 on port 3000 and
leave the tunnel pointing at the live service during staging. Verify
the current Origin and proxy behavior end to end. Rooms, connected
clients, and transfer state are in process memory, so pause new
sessions or use an announced quiet window to let active transfers
finish before an approved cutover. Retain the PM2 checkout for the
first rollback and one prior digest after moving to image-based releases.
[GitHub-hosted ARM64 runners](https://docs.github.com/en/actions/reference/runners/github-hosted-runners)

```bash
pm2 status
sudo logrotate --debug /etc/logrotate.conf
systemctl list-timers logrotate.timer
```

The disk timer records free space, RAM, and Docker usage once an hour. It
reports a failed check in the system journal below 4 GiB free. Review
image ownership before removing anything. Preserve the active images,
both Spendime rollback images, and the Home Assistant rollback image.

## Home Assistant

The standalone `homeassistant` container uses host networking, port 8123,
and the host D-Bus socket. Query the active `/config` bind mount before
restoring or taking a cold copy:

```bash
docker inspect --format '{{range .Mounts}}{{if eq .Destination "/config"}}{{.Source}}{{end}}{{end}}' homeassistant
docker exec homeassistant python -m homeassistant --version
curl -fsS -o /dev/null http://127.0.0.1:8123/
```

The original configuration and recorder are under
`/home/ivko/homeassistant/config`. The original 2026.5.4 image is also
pinned as `homeassistant-local-rollback:2026.5.4`. Keep the old image with
its matching configuration and SQLite recorder. A new Home Assistant
version can migrate both, and starting the older image against migrated
files is unsafe.

For upgrade testing, restore the configuration and recorder to a separate
directory and attach it only to an isolated test container. Leave the live
container on its original files until the staged checks pass. The 2026.12
series migrates HACS to Marketplace. Check the custom integration entries,
the startup and recorder migration, and dashboard dependencies before
switching. An isolated container can verify startup but cannot verify that
LAN devices and cloud integrations are reachable.

On December 18, 2026, the isolated 2026.12.2 test returned HTTP 200 and
converted the HACS entry to Marketplace. The stored entries for Bambu Lab,
WebRTC, Xiaomi Home, and Xiaomi Miot were retained. Integration setup
reported errors in isolation, including missing device or network
interfaces. The test container `homeassistant-upgrade-check` was stopped
after verification. Its private configuration copy was under
`/home/ivko/homeassistant/.maintenance-2026.12.2/check-config`. The live
2026.5.4 instance continued to serve on port 8123.

The subsequent network-connected trial used a fresh cold copy under
`/home/ivko/homeassistant/config-2026.12.2`, a loopback-only web port,
and startup guards that blocked action scripts and service calls. The
original container was stopped before the candidate joined the network.
Xiaomi Home, Xiaomi Miot, Google Cast, WebRTC, go2rtc, and Marketplace
loaded. Three Shelly entries were retrying, Bambu Lab entities remained
unavailable, and none of the three camera entities became available.
The three stored dashboards retained their view counts, Bubble Card and
Mushroom assets were present, the automation and script YAML matched, and
both recorders passed SQLite integrity checks.

The first fallback timer failed because `/run` is mounted `noexec` and the
unit attempted to execute its script directly. The candidate was stopped
before restarting the original container, whose HTTP endpoint returned
200. The off-Pi trial archive preserves history recorded during the trial.
Any future fallback unit must invoke `/bin/bash /run/pi-ha-guarded-trial/rollback.sh`
with the original container ID. That invocation was verified in a
no-downtime self-test after recovery. Test the fallback unit before
stopping the live container.

The downloaded 2026.12.2 image occupied about 3.61 GB of Docker image
storage. The isolated configuration copy occupied roughly 660 MiB, and
the network-connected copy another 610 MiB. Cleanup removed the four stopped
test containers, both trial configuration copies, the duplicate Pi export,
and the 2026.12.2 image cache after the off-Pi archive was verified and
cleanup was approved. Root free space returned to about 13 GB. The live
container, original configuration, volumes, and rollback images were retained.

The follow-up on 2026.5.4 used the latest read-only recorder states and
configured entries. The trial used runtime states, so the two samples have
different collection methods. Counts matched for Xiaomi Home (16 available),
Xiaomi Miot (25), Roborock (7), and Cast (2). Both samples showed all 69
Bambu Lab and all three camera entities unavailable. Shelly showed 8
available entities on 2026.5.4 and 9 in the trial, with three trial entries
retrying setup. The original Home Assistant stays on 2026.5.4.

Both installations used host networking and a D-Bus bind. The original
had privileged mode and explicit network capabilities. The guarded trial
omitted those settings and restricted its HTTP listener to loopback.
That difference matters for interpreting discovery and setup errors.
With the original live, TCP connections to the configured Bambu endpoint
and the one usable Shelly LAN IP timed out. Three Shelly entries lacked a
LAN IP in the standard fields used by the probe. Check device uptime,
current DHCP leases, and the Shelly-generation-specific push channel
before treating those errors as upgrade regressions. [Shelly networking
and push setup](https://www.home-assistant.io/integrations/shelly/#data-updates)

The verified off-Pi trial archive is
`C:\Users\ivko0\PiMaintenanceArchives\HomeAssistant-2026.12.2-trial\ha-trial.tar.gz`.
Its SHA-256 is
`38db481bc6a2886196b764d618b189e9cde1a03b31a33f4536aa4ad10da278d0`.
Use the accompanying `SHA256SUMS` before extracting. The archive contains
the trial configuration and recorder, diagnostics, container logs, and the
exact GHCR manifest. It contains sensitive configuration and belongs in
restricted storage. The manifest identifies the public image to pull for
a later reproduction. Keep the 2026.5.4 production image and its matching
configuration available for recovery.

## Automated backups

`pi-maintenance-backup.timer` schedules a backup each day at 04:15 Pi
local time with a delay of up to 15 minutes. The systemd units under
[`scripts/systemd`](../scripts/systemd) invoke
[`pi-maintenance-backup.sh`](../scripts/pi-maintenance-backup.sh) from
`/usr/local/sbin/pi-maintenance-backup`.

Each completed archive set in `/var/backups/pi-maintenance` is root-only.
It contains a custom PostgreSQL dump, global role definitions without
password hashes, host configuration, Home Assistant configuration, and a
consistent SQLite recorder snapshot. The host configuration archive contains
secrets. Protect the backup location and any off-Pi copy. The scheduled job
keeps the newest seven unpinned generated sets. It rotates an older set only
after its replacement has passed verification. The first restore-verified
set is pinned with a `.keep` marker. Manual backups are outside the managed
directory. The job still stops before starting a backup if the estimated
space would leave less than 4 GiB free. Copy verified sets to protected
storage off the Pi so a card failure can be recovered.

The first scheduled-format backup,
`/var/backups/pi-maintenance/20261218T100648Z`, passed all five checksums.
A restore to a network-isolated PostgreSQL instance using temporary
in-memory storage confirmed that all 20 protected tables retained RLS.

```bash
systemctl list-timers 'pi-maintenance-*'
sudo /usr/local/sbin/pi-maintenance-backup retention-plan
sudo systemctl start pi-maintenance-backup.service
sudo journalctl -u pi-maintenance-backup.service -n 25 --no-pager
read -r -p 'Backup directory: ' backup
sudo sh -c 'cd "$1" && sha256sum -c SHA256SUMS' sh "$backup"
```

Use the full SD-card backup for host recovery. For a database-only recovery,
verify the chosen archive and restore it to a disposable PostgreSQL 16
instance first. Create the required roles from the reviewed globals file.
Supply role passwords from the protected credential store when the target
needs authentication. Restore the application database, then check its
schema, row-level security, and runtime role before planning a production
restore. The `host-config.tar.gz` archive uses relative paths from `/`.
Inspect the archive and extract selected files to a staging directory
before restoring them on the host.

### Proposed encrypted off-Pi copy

After a local backup completes and its manifest verifies, send the complete
set to a client-encrypted restic repository on a separate host. Use an
append-only endpoint for the Pi, a restricted credential for its systemd
job, and a separate administrative credential for retention. Store a
recovery copy of the repository password somewhere other than the Pi.
Start with a 90-day off-Pi retention window and a monthly sampled restore
test. Keep manual backups and rollback files outside the retention job.
Review a retention dry run before authorizing any cleanup. [Restic
append-only and retention guidance](https://restic.readthedocs.io/en/stable/060_forget.html)

Two destination options serve different recovery needs:

- A second host or NAS at another location can run restic's append-only
  REST server over the private Tailscale network. The Pi gets access to
  write backups. A separate account or host applies retention.
- A separate cloud account or bucket can hold the encrypted restic
  repository using a supported S3-compatible backend. Set a budget alert,
  limit the automation credential to that repository, and test object
  versioning or immutability together with restore and retention before
  relying on it. Keep the recovery password outside the cloud account.

The copy timer should run only after the backup service has published a
completed timestamped directory. Validate its SHA-256 manifest, back up
that directory, and record the remote snapshot ID locally. Keep a second
copy of the recovery credentials and test a restore to disposable storage.
[Restic repository backends](https://restic.readthedocs.io/en/stable/030_preparing_a_new_repo.html)
