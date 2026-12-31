# Spendime production deployment

GitHub Actions runs `npm run test:deploy` (authentication, banking, repayments
and account balance corrections) against disposable PostgreSQL 16 on a hosted
Linux ARM64 runner. On `main`, a second hosted job builds and smoke-tests the
ARM64 runtime image and publishes it to GHCR as `sha-<commit>`. The Pi pulls the
registry digest reported by that push and uses it for both the app and banking
worker. Pull requests run hosted tests. The `deploy` branch is no longer part of
the release path.

The production override removes all build definitions and marks the database
volume as external. The deploy script verifies the live PostgreSQL container
uses the configured volume, which defaults to `spendime_postgres_data`. It
replaces only the app and worker using `--no-deps --no-build --pull never`.
PostgreSQL, the existing ports and network, banking configuration and key
mount, healthcheck, and Compose resource limits are inherited from the base
file.

## One-time cutover

1. After reviewing the change, merge it into `main` with the repository variable
   `SPENDIME_PRODUCTION_ENABLED` unset or set to `false`. This lets the hosted
   jobs test and publish while the existing containers keep serving traffic.
2. On the Pi, use the same OS account that runs the runner and owns the
   production checkout. Verify ARM64, access to the Docker daemon, Docker
   Compose with support for `!reset` and `up --wait`, and the presence of
   `bash`, `flock`, `curl`, and `jq`. On Raspberry Pi OS, install missing
   tools with `sudo apt-get install jq curl util-linux`. Check the live project
   and volume using the commands below. Keep its existing `.env` and key files
   in place. Resolve any discrepancy in project or volume name before rollout.
3. Disable any cron, timer, or other caller of
   `/home/ivko/update-spendime.sh` and retire that script from deployment use.
   Keep the existing app and worker containers available so the script can
   capture their image IDs, including an exited disabled worker. Check their
   health and confirm a rollback-compatible schema before proceeding.
4. In GitHub, give the existing Pi runner the custom label
   `spendime-production` in addition to its default `self-hosted`, `linux`, and
   `ARM64` labels. Set up the `production` environment for `main` only. If your
   plan supports required reviewers, they can hold a deployment for database
   changes or the initial cutover. Keep access to the production runner limited
   to trusted workflows and contributors. Protect `main` and require review for
   changes to workflows and deployment scripts. GitHub documents the isolation
   limits of [self-hosted runners](https://docs.github.com/en/actions/reference/security/secure-use#hardening-for-self-hosted-runners).
5. Check that the GHCR package `ivakalol/spendime` is linked to the repository.
   If a package already exists with separate permissions, grant this repository
   access under **Package settings → Manage Actions access** so its publish job
   can write and its deploy job can read. The jobs use their short-lived
   `GITHUB_TOKEN` with those job-specific permissions. Package visibility can
   remain private. See [GitHub package access settings](https://docs.github.com/en/packages/learn-github-packages/configuring-a-packages-access-control-and-visibility).
6. After confirming the backup and migration status, set the **repository**
   Actions variable `SPENDIME_PRODUCTION_ENABLED=true`. Start **Spendime CI
   and production** with **Run workflow** on `main`. Review the deploy output
   and verify the live app through the existing tunnel. Subsequent pushes to
   `main` deploy automatically when hosted checks pass and any environment
   protection rules are satisfied.

Check the live containers on the Pi without printing resolved secrets. The app
should be healthy. The worker may show `Exited (0)` when disabled.

```bash
cd /home/ivko/GitHub/spendime
docker compose version
docker compose ps --all
docker inspect --format '{{range .Mounts}}{{if eq .Destination "/var/lib/postgresql/data"}}{{.Type}}:{{.Name}}{{end}}{{end}}' \
  "$(docker compose ps -q postgres)"
```

The runner reads version-controlled files from the exact Actions checkout and
uses `/home/ivko/GitHub/spendime/.env` for the existing runtime settings. The
workflow leaves the on-Pi Git checkout untouched. For manual recovery, keep a
trusted local checkout or copy of the approved release's base Compose file,
production override, and script. Keep the GitHub runner's working tree separate
from the Pi's persistent project directory.

## Deployment checks and rollback

The deploy job serializes production rollouts in GitHub and skips an overtaken
`main` commit. The deploy script uses a host lock shared with manual rollbacks.
It checks PostgreSQL health and runs the candidate's existing runtime-role and
protected-table RLS checks in a disposable app container before switching any
services. After the switch it waits for the existing app healthcheck and checks
worker startup. A clean worker exit is valid.

Each rollout records the actual app and worker image IDs before replacing them.
On a failed cutover, the script tries to restore those images and reports the
deployment as failed. After a successful cutover, the previous app and worker
images stay pinned locally. If a rollout is interrupted, the same rollback
command restores the saved pre-cutover images. Run it as the runner account
from a trusted checkout of the Compose and deployment files used for the
release.

```bash
bash scripts/deploy-production.sh rollback
```

Rollback uses the current release's Compose settings and the existing `.env`
with the saved images. It requires the database schema to remain compatible
with those images. It requires no network or GHCR token. Rollback state and the
lock are stored under `/home/ivko/.local/state/spendime-deploy`. After a manual
rollback, set `SPENDIME_PRODUCTION_ENABLED=false` before the next rollout if
production needs to remain on the restored release during investigation.

The script removes only unused digest references in `ghcr.io/ivakalol/spendime`
and unneeded image pins it created under `spendime-local-release`. It checks
running and stopped containers before removing an image reference and avoids
global pruning. Historical untagged images and old local build tags are outside
that scope. After the first successful cutover, inspect any old
`spendime-app:latest` or `spendime-banking-worker:latest` tags individually before
removing them. Leave the `spendime-local-release` pins in place for offline
rollback.

## Database changes on an existing volume

The base Compose file mounts the numbered files in `database/init`. The
PostgreSQL entrypoint uses these files to bootstrap an empty data directory.
`001_schema.sql` creates the initial schema, `002_configure_app_role.sh`
configures the runtime role and grants, and the remaining files extend the
schema. A running production database keeps its existing schema across
container and application releases.

The repository has no production migration ledger. Review and apply only
the specific missing migration files for the release, in order, as the schema
owner. Use a current backup and rehearse the exact changes on an isolated
restore. Verify migration status and the app's runtime role on that restore,
then apply the reviewed, backward-compatible changes in an approved production
window before enabling the app rollout. Keep role setup and initialization
scripts out of this process. For example, use the following command after
confirming the file and working directory point to the reviewed revision.

```bash
docker compose exec -T postgres sh -c \
  'psql -X --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" --set ON_ERROR_STOP=1' \
  < path/to/reviewed-migration.sql
```

Confirm the named objects, grants, and RLS policies after applying the
migration. For project budgets and events, review `015_project_budgets.sql`
then `016_events.sql`, `017_spread_income.sql`, `018_recurring_payment_occurrences.sql`,
`019_partial_repayments.sql`, `020_bank_reconciliation.sql`, `021_ledger_behaviour.sql` and `022_transfer_reversal.sql` and confirm which are already present. The reimbursement
migration `011_reimbursements.sql` needs autocommit because it adds and then
uses an enum value. Review transaction behavior per file.

The preflight catches problems covered by `assertSafeRuntimeRole`, including
missing protected tables or disabled RLS. Review column, index, function, grant,
policy and data requirements separately. For future releases, adopt a
versioned migration ledger with migration IDs and checksums, baseline it
against the verified production schema, and make the app release declare its
required schema version. Run a separately approved migration job with a
schema-owner credential and a PostgreSQL advisory lock. Keep the app's
runtime role least privileged. Roll changes out in stages so the previous
application can still use the schema.

## Development and local tests

For a fresh local development database, copy `.env.example` to an untracked
`.env` and use distinct database-owner and application credentials. Follow any
banking key or mount setup used by your local checkout. The base Compose file
retains the local build and test workflow.

```bash
docker compose up -d --build
docker compose --profile test run --rm --build auth-test
```

Use `npm test` for the full suite with a dedicated local test database. See
[authentication setup and testing](authentication.md) and
[banking setup](banking-integration.md). Keep development volume resets scoped
to disposable development stacks.

PostgreSQL binds to loopback by default. Local database tools use
`POSTGRES_BIND_ADDRESS` and `POSTGRES_HOST_PORT` (defaults `127.0.0.1:5432`).
Use the application role to inspect runtime behavior and the schema owner for
reviewed maintenance. The application role sees protected rows only when its
session has the corresponding RLS user context.

## Reverse-proxy and CDN cache rules

Express assigns resource-specific cache headers in production:

- `/`, `index.html`, `sw.js`, and `sw-cache-migration.js` must revalidate and
  must not be stored as long-lived objects.
- `manifest.webmanifest` must revalidate.
- fingerprinted `/assets/*` and `workbox-<hash>.js` are immutable for one year.
- `/api/*` and `/health` are `no-store` and remain outside PWA caches.

The reverse proxy/CDN must respect these origin headers. In Cloudflare, create
a highest-priority **Cache Rules → Bypass cache** rule for `/sw.js` and
`/sw-cache-migration.js`; do not apply a `Cache Everything` or Edge TTL override
to HTML, the manifest, or either worker script. After first deploying this cache
migration, purge the existing cached `/sw.js` once at Cloudflare. This purges
only the public worker response—not cookies or application data—and lets clients
obtain the new updater immediately instead of waiting for an old edge TTL.

Verify the deployed policy:

```bash
curl -I https://spendime.ivaylo.tech/
curl -I https://spendime.ivaylo.tech/sw.js
curl -I https://spendime.ivaylo.tech/manifest.webmanifest
curl -I https://spendime.ivaylo.tech/assets/<current-hashed-file>.js
```

The public Privacy Policy and Terms of Service are React routes at `/privacy`
and `/terms`; they do not require a session. Before publishing the drafts, review
the factual and legal open items in `docs/legal-publication-review.md`. After a
deployment, open both URLs in a signed-out browser and verify that an
unauthenticated request receives the app shell with HTTP 200:

```bash
curl -I https://spendime.ivaylo.tech/privacy
curl -I https://spendime.ivaylo.tech/terms
```

`sw.js` should never report a Cloudflare cache HIT. HTML and the worker should
show revalidation/no-store intent, while the fingerprinted asset should show
`max-age=31536000, immutable`.
