# Architecture and product decisions

These entries describe implemented behavior and its consequences. Original
motivations are documented only where established. For a new decision, record
the date, rationale, trade-off and evidence. Mark superseded entries explicitly.

## 01 · Serve the client and API together

Express serves the Vite build and API under one origin. The browser uses
an opaque HttpOnly session cookie. Changes to public URLs, proxies or origins
must preserve session restoration and write-origin checks. See
[authentication](authentication.md) and [server assembly](../src/server/app.ts).

## 02 · Enforce ownership in PostgreSQL

The API derives identity from a validated session. User transactions set
transaction-local identity for row-level security. A privileged test role
can mask ownership bugs. Use the restricted application role and run
[database preflight](../src/server/check-database.ts) after schema changes.

## 03 · Keep monetary values exact and currencies separate

The [API](api.md) exchanges decimal strings backed by PostgreSQL numeric values.
Chart coordinates may lose precision. Keep them out of totals and writes.
Reporting currency selects a view. Combining currencies would require a
separate exchange-rate policy and data source.

## 04 · Separate bank ingestion from ledger effects

The [worker](../src/banking-worker.ts) runs independently of the web process.
Provider records enter staging and can be matched, ignored or posted. Preserve
deduplication and review state when retrying. Enforce owner and runtime gates
on the server. See [rollout](banking-owner-rollout.md).

## 05 · Share one ledger across interfaces

Experimental and New use the same routes, queries and financial rules. Device
preference affects presentation. Changes to shared pages can affect both modes.
See [frontend](frontend.md).

2 January 2027: Experimental became the default and Old was removed. A new
versioned preference key moves every user once and respects later choices.

## 06 · Review existing database upgrades separately

Fresh PostgreSQL volumes run ordered init scripts. Existing volumes require
review of missing migrations. The [deployment workflow](../.github/workflows/deploy.yaml)
checks a fresh schema and the [production script](../scripts/deploy-production.sh)
checks compatibility. Neither establishes the complete upgrade history of
an existing database. Follow the [deployment procedure](deployment.md).

## 07 · Show balances only from recorded dates

2 January 2027: an account joins the balance chart on the day it was created or
on its first entry, whichever is earlier. Showing its opening amount on older
dates would state a balance nobody recorded. The trade-off is a visible step
when an existing account is added later. Archived accounts are excluded, as in
the current total. See [dashboard repository](../src/server/domains/dashboard/repository.ts).
