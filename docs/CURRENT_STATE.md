# Spendime today

Reviewed 31 December 2026 against repository revision `b652b47`. This is a
source snapshot. The version running on the Pi was not independently checked.

**Audience** — The creator and a few friends, roughly three active users.
The current service is self-hosted on a Raspberry Pi. The long-term goal is
a public phone app with data stored on the device.

**Current focus** — Finish and simplify the experience for friends. Features
are hard to find without the creator's help. Improve dashboard clarity and
transaction transparency before expanding banking access or scaling up.
See [priorities](ROADMAP.md) and [product rules](PROJECT_CONTEXT.md).

## What exists and how it works

The browser uses React, Vite and TanStack Query. Express serves the built
client and API. PostgreSQL holds the records and enforces row-level security.
Follow a screen from [pages](../src/client/pages) through [queries](../src/client/api/queries.ts)
to the matching [server domain](../src/server/domains) and [SQL](../database/init).
Names below are source landmarks.

| Area | User capability and implementation |
|---|---|
| Public site and installation | Landing page, previews, tutorials and legal pages. `client/public`, `shared/publicSite.ts` and `server/publicSite.ts` coordinate routes. Vite builds the PWA. Financial writes require the server. |
| Sign-in | Email and password registration, login and logout. `server/auth` manages revocable sessions. Protected routes restore the session using an HttpOnly cookie. |
| Home and analytics | Balances, spending trends, category breakdowns and comparisons. `dashboard/repository.ts` computes reporting data. `newInterface/Overview.tsx` and `DashboardPage.tsx` present it. |
| Accounts | Create, manage, archive and correct balances. The accounts domain checks the expected balance and records the difference as an entry. |
| Transactions | Quick Add, filtering, edits, transfers, bulk assignment and reversal. `features/QuickAdd.tsx` and `TransactionsPage.tsx` use the transactions domain. Linked transfer legs and fees share a group. |
| Timing and repayments | Amortized expenses and spread income separate period reporting from cash movements. Refund links, split reimbursements, lending and partial repayments connect credits to earlier expenses. See `transactions/spendingLink.ts` and reporting views. |
| Categories, projects and events | Organize entries with ordered categories, project budgets and event groupings. Separate domains manage each. `shared/transactionAssignment.ts` supplies shared assignment logic. |
| Recurring payments | Rules describe schedules. `recurring/occurrence.ts` and recorded due dates distinguish occurrences from posted transactions. |
| Assets and liabilities | Asset contributions, valuation history and debt tracking use separate assets and liabilities repositories. Explicit valuations override contribution-based estimates. |
| Banking | Only the configured owner has access. Enable Banking, a separate sync worker, staging and reconciliation connect bank records to ledger entries. See `banking/sync.ts` and the two Banking pages. Live provider operation was not tested here. |
| Settings | Reporting currency, profile timezone and budget month start affect reporting. English/Bulgarian and New/Old interface choices affect presentation. New is the default. See `SettingsPage.tsx` and `shared/budgetMonth.ts`. |

## Verification and limits

- Typecheck and production build passed. All 398 tests passed across 44 files in
  two batches (313 + 85). The second batch used disposable PostgreSQL 16 for
  the six integration suites. Database role and schema preflight passed.
- Fresh initialization includes scripts 001–022. Existing volumes require
  [migration review](deployment.md). The deploy test subset covers three files.
- The [legal review checklist](legal-publication-review.md) remains relevant
  before wider release. No fresh usability study, production inspection,
  live bank sync or phone-local storage prototype was part of this audit.

Keep this page a snapshot. Replace outdated entries when capabilities,
audience or priorities change. Keep implementation history in Git.
