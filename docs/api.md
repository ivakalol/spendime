# Financial API reference

All endpoints are under `/api`, require the `spendime_session` HttpOnly cookie,
and return JSON. Success responses use `{ "data": ... }`; paged responses also
include `meta`. Errors use `{ "error": { "code", "message" } }`.

Every operation derives ownership from the validated session. Client-provided
`user_id` values are not accepted. Resource IDs belonging to another user are
normally indistinguishable from missing IDs and return `404`.

## Exact decimal contract

Request money as a JSON string with at most four decimal places:

```json
{ "amount": "29.99", "currency": "EUR" }
```

PostgreSQL `numeric` values remain strings in responses. No global `pg` numeric
parser, `Number`, or `parseFloat` conversion is used. Stored money normally has
four places (`"29.9900"`), daily amortization and percentage returns have six
places, and aggregate scales follow PostgreSQL's exact result type. Frontend code
must treat these values as decimals, not JavaScript numbers.

Currencies are three-letter uppercase codes. Analytics never combines different
currencies; results are grouped by currency because Step 4 has no FX-rate model.

## Accounts

- `GET /api/accounts?includeArchived=false`
- `GET /api/accounts/:id`
- `POST /api/accounts`
- `PATCH /api/accounts/:id`
- `DELETE /api/accounts/:id` — archives; never removes history
- `POST /api/accounts/:id/restore` — restores an archived account
- `DELETE /api/accounts/:id/permanent` — permanently removes an archived account without history

```json
{
  "name": "Revolut",
  "kind": "checking",
  "currency": "EUR",
  "openingBalance": "100.00",
  "institution": "Revolut"
}
```

Kinds are `cash`, `checking`, `savings`, `credit`, `investment`, and `other`.
Responses include exact `currentBalance` from the `account_balances` view.
Currency is immutable, and archived accounts cannot receive new transactions or
appear in dashboard account balances. Permanent deletion is restricted to archived
accounts that are not referenced by transactions or recurring rules.

## Categories

- `GET /api/categories?includeArchived=false`
- `GET /api/categories/:id`
- `POST /api/categories`
- `PATCH /api/categories/:id`
- `DELETE /api/categories/:id` — archives custom categories

Kinds are `expense`, `income`, and `both`. Seeded system categories are exposed
with `isSystem: true` and cannot be edited or archived. Historical transactions
retain references to archived custom categories.

## Transactions

- `GET /api/transactions`
- `GET /api/transactions/:id`
- `POST /api/transactions`
- `PATCH /api/transactions/:id`
- `DELETE /api/transactions/:id?reason=mistake` — voids; never hard-deletes

List query parameters:

- `limit` (default 50, maximum 100) and `offset` (maximum 100000)
- `from` inclusive and `to` exclusive, both ISO timestamps with offsets
- `accountId`, `categoryId`, `assetId`, `liabilityId`
- `uncategorized=true` returns active entries with no effective category that accept category assignment. Transfers, reimbursements, money lent and reversed entries are excluded. This combines with search, account, date and kind filters before pagination.
- `kind`
- `includeVoided=true|false`
- `sort=occurredAt|amount|createdAt`
- `direction=asc|desc`

Sort fields map through a fixed server whitelist; no user SQL fragment is used.

Kinds are `expense`, `income`, `refund`, `reimbursement`, `transfer`, `asset_purchase`, `asset_sale`,
`liability_drawdown`, `liability_payment`, and `adjustment`. Methods are
`standard`, `amortized`, and `recurring`.

Standard expense example:

```json
{
  "kind": "expense",
  "sourceAccountId": "<uuid>",
  "categoryId": "<uuid>",
  "amount": "29.99",
  "currency": "EUR",
  "occurredAt": "2026-01-02T10:30:00.000Z",
  "description": "Groceries"
}
```

Amortized expense example:

```json
{
  "kind": "expense",
  "method": "amortized",
  "sourceAccountId": "<uuid>",
  "amount": "1200.00",
  "currency": "EUR",
  "occurredAt": "2026-01-02T10:30:00.000Z",
  "amortizationStart": "2026-01-02",
  "amortizationEnd": "2027-01-01"
}
```

The inclusive 365-day range produces `dailyImpact: "3.287671"`. The full
`1200.0000` leaves the account on `occurredAt`; utility analytics recognize only
the daily amount on each covered date. It is never counted both ways in the same
metric.

A transfer uses one atomic row with owned source and destination accounts. It
changes both account balances but is excluded from spending and income. Accounts
must use the transaction currency; FX transfers are not yet modeled.

Editing a transaction can change its category, amount, date, or participating
account. Because balances are derived from active transaction rows, moving an
expense from one account to another refunds the original account and debits the
replacement account atomically. Deleting a transaction voids its audit record
and reverses every account-balance effect for all transaction kinds. Linked asset
purchase contributions are voided in the same database transaction.

Asset purchases are also distinct from consumption. Creating an
`asset_purchase` creates an asset contribution in the same database transaction.
Voiding or editing that purchase updates its contribution and cost basis.

## Assets, contributions, and valuations

- `GET /api/assets?classification=appreciating&includeArchived=false`
- `GET /api/assets/:id`
- `POST /api/assets`
- `PATCH /api/assets/:id`
- `DELETE /api/assets/:id` — archives
- `GET /api/assets/:id/contributions?limit=50&offset=0`
- `POST /api/assets/:id/contributions`
- `GET /api/assets/:id/valuations?limit=50&offset=0`
- `POST /api/assets/:id/valuations`
- `PATCH /api/assets/:id/valuations/:valuationId` — corrects a value or note

Asset creation records the opening principal as the first contribution:

```json
{
  "name": "VWCE",
  "classification": "appreciating",
  "currency": "EUR",
  "acquisitionDate": "2025-01-01",
  "initialContribution": "2000.00",
  "currentValue": "2000.00"
}
```

Incremental contribution:

```json
{
  "amount": "100.00",
  "currency": "EUR",
  "contributedAt": "2026-01-02T10:00:00.000Z",
  "sourceAccountId": "<optional-account-uuid>",
  "currentValue": "2340.00",
  "note": "Monthly DCA"
}
```

Providing an account creates a linked `asset_purchase` cash movement. Omitting
it records contributed principal for an opening/imported position without
inventing cash history.

`cumulativePrincipal` is the sum of non-voided contributions. `absoluteReturn`
is current value minus cumulative principal. `percentageReturn` is the simple
unrealized return:

```text
(current market value - cumulative principal) / cumulative principal * 100
```

For contributions of 2000 + 100 + 100 and current value 2340, the API returns
principal `2200.0000`, gain `140.0000`, and simple return `6.363636`. This is not
IRR, XIRR, time-weighted return, or money-weighted return.

Changing `currentValue` uses the existing database valuation trigger exactly
once. Posting the same value still records a dated observation. Historical-only
valuations use `setAsCurrent: false` and require `valuedAt`.
Correcting the latest valuation also updates the asset's current market value;
correcting an older observation leaves the current value unchanged.

Straight-line depreciation fields are stored and exposed, but Step 4 does not
invent an automatic depreciation scheduler. The supplied/current market value
remains authoritative.

## Liabilities

- `GET /api/liabilities?includeClosed=false`
- `GET /api/liabilities/:id`
- `POST /api/liabilities`
- `PATCH /api/liabilities/:id`
- `DELETE /api/liabilities/:id` — changes status to `cancelled`

The API exposes original principal, outstanding balance, annual interest rate,
dates, and status. Drawdowns increase the outstanding principal. Payments
reduce it and close the debt at zero. Edits and reversals apply the difference.
Record interest as a separate expense. Migration 021 uses existing balances
as the baseline and does not replay historical payments.

## Recurring rules

- `GET /api/recurring-rules?includeInactive=false`
- `GET /api/recurring-rules/:id`
- `POST /api/recurring-rules`
- `PATCH /api/recurring-rules/:id`
- `DELETE /api/recurring-rules/:id` — pauses by setting `isActive=false`

Intervals support `day`, `week`, `month`, and `year`, with positive
`intervalCount`, start/next/end dates, and the same owned reference checks as
transactions. The list returns `nextUnpaidOn` separately from the schedule
anchor `nextDueOn`. Users can link or record an expense, income or transfer
for an occurrence. Reversals reopen that date. Nothing posts automatically.

## Project budgets

- `GET /api/projects` lists owned projects, including archived projects.
- `POST /api/projects` accepts a `name`, positive decimal-string `budget`,
  and `currency`. The chosen currency is fixed for that project.
- `GET /api/projects/:id` returns the lifetime summary.
- `PATCH /api/projects/:id` accepts `name`, `budget`, or `isArchived`.
- `GET /api/projects/:id/entries?limit=25&offset=0` lists linked transactions
  with gross, refunded, reimbursed, and net amounts.
- `PUT /api/projects/transactions/:transactionId` sets `projectId` or unlinks
  with `{ "projectId": null }`. Each transaction has at most one project.

Project spending uses the full purchase amount less active matched bank
refunds and the expense's share of linked reimbursements. Assign separately
recorded refunds to the project to include them. Voids and conversions to
non-spending remove the link. Moving a purchase also moves its matched
credits in project spending. Archived projects retain their links and allow
unlinking. Budget changes and project links do not write ledger amounts.

## Events

- `GET /api/events` lists owned events. `POST /api/events` creates one with a
  `name`, and `PATCH /api/events/:id` renames it.
- `GET /api/events/:id` returns net spending totals and category subtotals
  for each currency. `GET /api/events/:id/entries?limit=25&offset=0` lists links.
- `PUT /api/events/transactions/:transactionId` sets `eventId`, or unlinks
  with `{ "eventId": null }`. `POST /api/transactions` also accepts an optional
  `eventId` to create and link an eligible entry in one transaction.

An eligible transaction can belong to one event alongside its normal category
and project. Matched bank refunds and allocated reimbursements reduce the
original expense in its category. Link separately recorded refunds directly
to the event and set their category in the ledger. Event amounts are grouped by
currency, with no conversion.

## Bulk transaction assignments

`POST /api/transactions/bulk-assign` takes `transactionIds` and either
`{ "action": "event", "eventId": "…" }` or
`{ "action": "category", "categoryId": "…" }`. Send `null` as `categoryId`
to clear the selected categories. The endpoint accepts up to 400 transaction
IDs. Every selected transaction must belong to the caller and support the
requested action. Category assignments require an active category compatible
with every selected transaction. The batch is atomic and returns `204` on
success.

## Dashboard analytics

`GET /api/dashboard?timeframe=monthly&anchor=2026-01-15`

`GET /api/dashboard?timeframe=custom&from=2025-09-30&to=2026-09-29`

`trends.history` holds the running balance of active accounts as `{ currency, day, balance }`.
An account counts from its creation or first entry, whichever is earlier. `trends.lent`
holds outstanding lending as `{ currency, day, amount }`. Both list only days with a change,
opening with the carried amount. Single-day ranges use `YYYY-MM-DDTHH` hours.

Timeframes are `daily`, `weekly`, `monthly`, `6-month`, and `annual`. `anchor`
defaults to today's date in the user's configured IANA timezone.

Calendar semantics:

- starts are inclusive and ends are exclusive;
- daily is one local calendar day;
- weekly starts Monday according to PostgreSQL ISO week behavior;
- monthly starts on the first local day of the month by default. With
  `customMonthEnabled`, it uses the cycle containing the anchor date and the
  profile's `monthStartDay`. The end is the next cycle's start, exclusive;
- 6-month includes the anchor month and the five preceding months;
- annual is the local calendar year;
- custom accepts an inclusive local `from` and `to` date, including full-history ranges;
- local boundaries are converted independently with `AT TIME ZONE`, so daylight
  saving changes are respected rather than approximated with a fixed offset.

Response groups include:

- `cashFlow`: ordinary actual spending/income/net, asset purchase/sale cash,
  and liability drawdown/payment cash as separate fields;
- `utilityImpact`: standard expense on its local day plus the daily slice of
  amortized expenses;
- `assetSummary`: principal, market value, gain/loss, and simple return;
- `liabilitySummary`;
- `spendingByCategory`;
- `accountBalances`;
- bounded trend series for actual cash, utility cost, and changes in unrealized
  asset gain after subtracting contributed principal at each valuation.

Transfers are excluded from income and spending. Asset appreciation is never
cash income. Asset purchases are not consumption. All aggregation is performed
in PostgreSQL; the frontend receives compact series rather than full history.

## RLS and data integrity

`PATCH /api/auth/preferences` accepts optional `baseCurrency`, `timezone`,
`completeOnboarding: true`, `customMonthEnabled: boolean`, and `monthStartDay:
integer` (1–31). Preferences belong to the authenticated user and are returned
by registration, login and `/api/auth/me`. Disabling custom months retains the
chosen day for later use. In short months days 29–31 use the final calendar day.
`monthly` and `last-month` compare full adjacent budget cycles; `this-month`
compares elapsed calendar days, capped at the previous cycle's end. Other
timeframes keep their existing semantics. All money aggregation remains in SQL.

Every handler runs through `withUserTransaction`, which parameterizes the
authenticated session user in transaction-local `app.current_user_id`. RLS and
same-user composite foreign keys form independent ownership boundaries. The app
refuses to start with an RLS-bypassing, superuser, owner, or incompletely
protected runtime role.

Multi-step transfers, asset purchases/contributions, valuation changes, and
voids share one transaction. Financial history uses archive/status/void fields
instead of destructive deletion.

## Tests

```bash
docker compose --profile test run --rm --build auth-test
npm run typecheck
npm run build
```

The integration tests use PostgreSQL, exercise cross-user RLS, and remove only
their uniquely identified test records.

## Money paid back

Use `kind: "reimbursement"`, `method: "standard"`, a destination account and
a positive amount. You must set `originalTransactionId` to the exact expense being repaid.
The expense must belong to the same user, be active and use the same currency.
Multiple partial repayments are supported; their active total cannot exceed
the original expense. Validation locks the original expense to prevent concurrent
repayments from exceeding it.

The original `amount` remains the bank debit. Responses include
`reimbursedAmount` and `netExpenseAmount`: Happy 100 minus 80 repaid = 20 of
personal spending. The repayment inherits the original category dynamically.
Reports and amortized utility costs use the remaining expense in its original
period. The repayment is not deducted again in its receipt period. Account
balances and net cash flow retain the actual bank movement dates and amounts.
Legacy unlinked reimbursements keep their previous receipt-date accounting
until linked. Creating or editing reimbursements through the API requires a link.

An expense with active repayments cannot be voided, converted, changed to another
currency, or reduced below its returned total. Edit or void the repayments first.
Changing or voiding a repayment immediately recalculates the original expense.

Income can be reclassified as a reimbursement and linked without creating a
duplicate. Clear `originalTransactionId` when changing back to income.
`GET /api/transactions?dayTotals=true` adds `meta.days` with `{ day, currency, amount }`
when sorted by `occurredAt`. Days use the profile timezone. Amounts cover every
matching entry, including those on other pages. Money in is positive, money out is
negative and transfers are zero unless `accountId` selects one side.

`GET /api/transactions?kind=expense&search=Happy` searches description and merchant;
normal pagination applies. `GET /api/transactions?kind=reimbursement` lists repayments.
Bank reconciliation can match manually recorded repayments to incoming credits.

## A received transfer covering several expenses

Reclassify the existing income entry with `kind: "reimbursement"`,
`originalTransactionId: null`, and `reimbursementAllocations`, for example:

```json
{"reimbursementAllocations":[{"expenseId":"<hotel uuid>","amount":"50"},{"expenseId":"<dinner uuid>","amount":"30"}]}
```

Shares must total at most the received amount, be positive and refer to distinct
active expenses belonging to the same user and using the receipt currency.
Each share reduces its original expense in its original period and category.
Editing or voiding the receipt recalculates all linked expenses atomically;
its balance effect remains one incoming transfer. Single-expense links remain
supported. The UI lets the user choose the existing received payment from an
expense, or mark a received income as **Someone paid me back** and choose its
expenses. No category selection or duplicate bank movement is needed.

After migration `019_partial_repayments.sql`, use
`GET /api/transactions?repaymentFor=<expense uuid>&currency=EUR` to find income
and partially assigned receipts with room for another share. The returned
`availableRepayment` is the unused amount. `PATCH /api/transactions/:id/repayment`
on the receipt with `{"expenseId":"<expense uuid>","amount":"5"}` appends one
share atomically. The entire receipt is classified as a repayment. Only the
assigned portion reduces spending. The remainder stays available for another
expense by default. Set `remainderIsIncome` to true to count the remainder as income instead. This preserves one cash movement. Use the ordinary transaction editor to
change existing shares. With migration 020, `repaymentCapacity` is the maximum
additional amount that an expense can accept after linked bank refunds and
active repayments. The API rejects edits that exceed the combined limit.

Bank account links expose `syncRetryAt` when a sync failed for that account.
The bank review queue includes `reviewReason` for `possible_duplicate` and
`refund_overlap`. Only an unposted, booked duplicate candidate can be dismissed
through `POST /api/banking/review/:id/ignore-duplicate`. This preserves the
staging record. Posting a conflicting refund returns HTTP 409 until resolved.

## Money lent to another person

Migration: `014_money_lent.sql`, after migration 013, before deploying the new code.
A loan remains one outgoing ledger movement (`kind: "expense"`) with
`isLending: true`, required `loanBorrower`, and optional `loanDueOn` (date).
Use the standard method with no category, asset, liability, schedule or spread dates.
Existing payments can be reclassified via PATCH without another debit.

Loans are excluded from actual spending and utility costs. Their outgoing and
incoming bank movements remain in balances and actual net cash flow. Use the
existing repayment links/splits for money returned, excluded from income.
Responses include `outstandingAmount` and `reimbursedAmount`; these recalculate
after partial, full, edited or voided repayments. Dashboard `moneyLent` totals
all outstanding loans by currency, regardless of selected reporting period.
`GET /api/transactions?lending=true` filters loans. Names are searchable.
Bank categorization is locked for loans to preserve this classification.
To correct a loan back to ordinary spending, clear `isLending`, `loanBorrower`
and `loanDueOn` together. Changing the type of movement or reducing/voiding
a loan with linked repayments remains protected by the repayment rules.

## Ledger changes in migration 021

Use `PATCH /api/transactions/:id/refund` with `expenseId` to link a standard
credit to a purchase. Passing null returns it to income. Both operations
preserve the cash movement. Imported amounts and original accounts are locked.
Pairing unequal same-currency amounts requires a confirmed positive `fee`
equal to the difference. Separate booking dates retain their own ledger legs.

Without an explicit valuation, a contribution increases estimated market
value by the contributed amount. An explicit market value overrides this estimate.

## Correcting the current account balance

PATCH an account with `currentBalance` (the actual balance) and
`expectedCurrentBalance` (the recorded balance shown when opening Manage).
The server rejects a stale balance with 409. It creates exactly one difference
entry in the Unrecorded category: expense for a lower balance, income for a
higher balance, nothing when equal. The correction is dated now and included
in reports; opening balance and historical transactions are preserved. Account
settings and the entry save atomically. Archived accounts must be restored first.
No database migration is needed.

### Spread income

Apply 017_spread_income.sql after 016 and before updating the server.
POST and PATCH transactions accept optional integer `incomeMonths` (2–120)
for income. PATCH with null to remove the allocation. A single receipt stays
in the ledger. The dashboard's `allocatedIncome` lists totals by currency for
periods containing a share, including ordinary income. Shares fall on the
local receipt day each month, clamped to month end. Cash flow and charts
keep the original receipt date. No scheduled transfers are created.
