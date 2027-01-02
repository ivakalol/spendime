# Spendime Experimental

2 January 2027 · Implemented as the default interface · Prototype 3 is the approved reference

**Implemented** — [Phone](implemented/home.png) · [Activity](implemented/activity.png) · [Accounts](implemented/accounts.png) · [Desktop](implemented/desktop.png) · [Allocation](implemented/repayment.png) · [New payment](implemented/new-repayment.png) · [Bulgarian](implemented/bg.png)

**Prototype** — [Iteration 3](redesign/preview.html) · [Iteration 2](redesign/v2/preview.html) · [Iteration 1](redesign/v1/preview.html). The owner approved [Wallet S](redesign/mark-1.svg) as the official logo. Carry it through future prototypes and use it across web, favicon and PWA assets.

[Phone](redesign/home.png) · [Simple card](redesign/simple.png) · [Desktop](redesign/desktop.png) · [Allocation](redesign/repayment.png) · [Bulgarian More](redesign/more-bg.png)

## Iteration 3

- The green card leads with active account balances. Each nonzero row opens its records. EUR shows a fictional current portfolio valuation of €3,250, €80 lent and €450 outstanding on a bike loan after an €85 principal payment. USD demonstrates the simple card. Do not combine currencies. Net worth is deferred to keep cash distinct and avoid overlap with investment accounts.
- Metrics use icon buttons. Dates use a secondary tab row. The balance readout adds historical lending outstanding from dated payments. Current asset and debt snapshots stay off the historical chart.
- Choose Dinner with Mira → Someone paid me back → Use existing → Mira. Apply €30 of €100. Apply €50 to Nordic Design Collective and count the €20 remainder as income. Open the receipt to edit or remove a share. The default remainder waits for allocation and is excluded from income. The original amount and bank identity are preserved. A new payment moves cash separately.
- Chrome verified the €30/€50 split and €20 income, rejection above €60, editing and removal, unchanged €12,738.50 balance and a new €10 receipt raising it to €12,748.50. Tested chart hover, touch drag, keyboard and custom dates. Checked both languages at 320, 390, 430, 768 and 1440 px. No physical device or live service used.
- Demo receipts use integer cents and an in-memory allocation list. No data persists across reloads.
## Iteration 2 (archived)

Open preview.html with its sibling files in a browser. Everything runs in memory. Reload to restore 31 December 2026. Wallet S is the recommended mark because the folded wallet suggests money and the letter connects it to Spendime at icon sizes. The receipt and coin eye remain alternatives.

- [Home](redesign/home.js) shows balance, spending or spread cost. Drag, hover, use arrow keys or open Explore. The calendar opens custom dates. The arrows move through periods. Selecting a spending category keeps the breakdown visible and narrows recent entries.
- [Activity](redesign/activity.png) and [Accounts](redesign/accounts.png) are pages. Filter, select and assign entries. Open Dinner with Mira to record a payment or link Mira. Review the imported €102 outgoing and €100 incoming entries to confirm the €2 transfer fee. Corrections show a preview before adding an entry.
- More opens a grouped sheet. Settings separates device preferences from account choices and previews the budget month. The owner switch illustrates bank menu visibility. It does not grant access to any service.
- Projects and events have separate destinations and a shared New choice. A budget shows remaining funds. An event shows gross spending, amounts returned and personal cost.
- [Sample data](redesign/ledger.js), [navigation](redesign/preview.js), [transaction actions](redesign/activity.js), [management](redesign/manage.js) and [styles](redesign/preview.css) are design artifacts only. Keep real reporting in the server and use existing authenticated queries for implementation.

The demo fixes calendar dates to Sofia, models two decimal places and represents split receipts as separate portions. It is a walkthrough of representative interactions. It does not implement full bank staging, recurring execution, valuations, debt schedules, real profile changes, storage, server safeguards or all production editing combinations. The profile, bank and reminder examples are simulated. 

## Confirmed in the interview

- Lead with all current account balances. Keep currencies separate. Show balance first and provide spending and spread cost views. Keep income, spending and difference totals interactive.
- Day, week, month, six months and year. Month follows the calendar or the configured budget month. Show exact dates in the profile timezone.
- Follow with a spending pie and recent activity. Selecting a category filters the activity immediately. Selecting it again clears it.
- Light, warm, understated. The goal is for a friend to manage money on a phone without coaching.

## Proposed design

Home → Activity → Add → Accounts → More. Keep Add reachable from every main view. Use a bottom bar and sheets on phones. On wide screens move navigation up and put spending and activity beside history. Keep one reading order for keyboard and assistive technology. More groups planning, tracking, management and help. Show bank options only when permitted.

Use warm white #fffdf8, petrol #123638 for text and selected controls, teal #00796d for actions, muted #536968 and thin dividers. Use the existing sans stack with tabular figures, 32–44 px balance, 19 px section titles, 15–16 px body and 13 px supporting labels. Aim for 44 px controls, visible focus, text equivalents for charts and reduced motion. Reserve category colors for charts and corresponding entries. Test copy in both languages before fixing control widths.

Use current balance independently of the selected dates. Start with the period to date. The demo ends 31 December 2026 and uses a trailing week, six calendar months and a calendar year. Decide exact week boundaries during implementation. Keep the income minus spending difference separate from savings or change in wealth. Show upcoming payments and amounts owed in expandable summaries after activity, with urgent actions surfaced earlier only when relevant.

## Discovery

Read [feature map](CURRENT_STATE.md), [product rules](PROJECT_CONTEXT.md), [audit](usability-audit.md), [roadmap](ROADMAP.md), [design guide](DESIGN_SYSTEM.md) and [decisions](DECISIONS.md). Graphify at local HEAD traced Interface, QuickAdd and spendingLink. Existing local changes were documentation and agent instructions. See [frontend](frontend.md) for runtime behavior.

- New on a 390 px phone presented Month as 4 Dec–2 Jan. Overview places activity before categories. SpendingCharts keeps selection locally. Fetch matching activity for the whole range by effective category, currency and dates, including linked credits. Filtering the handful of recent rows misses older matches. Keep the full pie in view. Represent net credits separately when slices would be negative.
- Dashboard repository returns current account totals and flows. A running account balance needs an opening point and actual account movements, including transfers, fees, investments and loan movements. Reconcile endpoints with account totals. Define archived account inclusion and historical boundaries explicitly. Preserve decimal strings and use chart coordinates only for plotting.
- In the expanded dinner row assignment competes with correction. TransactionsPage opens ReceivedPaymentPicker for an expense. QuickAdd already accepts an original expense and sends originalTransactionId for a reimbursement. Reuse that create path after verifying atomicity and retries. Reuse existing receipt allocation for posted credits. Staged bank rows still need review.
- [Monzo Trends](https://monzo.com/help/budgeting-overdrafts-savings/trends-spending-and-balance-web) separates running balances from category analysis. [YNAB inflows](https://support.ynab.com/en_us/how-to-add-income-and-other-inflows-H1ZNjfZJi) asks whether money offsets a purchase. Apply both distinctions directly where the user sees the amount.

## Evidence and handoff

Baseline production build passed. Headless Chrome served the built client through intercepted requests with fictional data. Inspected New overview, dinner detail and Quick Add. No server, database or provider was used for this walkthrough. This is a design review, not a usability study.

Iteration 2 was inspected in isolated Chrome at 320, 390 and 1440 px, with additional navigation checks at 430 and 768 px. Both languages were exercised. Tests covered touch drag, hover, keyboard exploration, custom dates, category filters, search, bulk assignment, editing, a refund, matching transfers, account correction and reversal, archiving, group creation, reminders and budget preview. No physical phone, screen reader or real-user testing has been done.

In iteration 2, try Dining → Dinner with Mira → record €20 → link Mira's existing €15. Expect €60 paid, €35 returned and €25 personal spending. Only the new €20 increases cash. The existing receipt moves out of income. Then edit the dinner to €65 and refund €5. Expect €25 personal spending again.

For an uncoached test start with €100 cash, spend €60, receive €20 back and ask the participant to explain €60 cash and €40 spending. Ask them to correct the receipt and reverse it. Record first hesitation and any incorrect interpretation.

## Release verification

2 January 2027. All data was fictional and local. No production service, database
or banking provider was used. Banking used an in-memory provider.

| Check | Result |
|---|---|
| Typecheck, build, ARM-neutral `npm ci` from a clean copy | Passed |
| Full suite on a fresh PostgreSQL 16 with the restricted role | 406 tests in 44 files passed |
| Browser workflows in Experimental and New | 14 in each, all passed |
| Banking, sign-up, sign-out, onboarding, public pages | Passed |
| 14 pages × 2 interfaces × 2 languages × 320, 390, 768, 1440 px | No overflow, browser error or untranslated text |
| Same week in both interfaces | Same balance, income, spending and net cash flow |
| Update from the previous service worker | Preload turned off, bank return and offline start work |

Repayment example: €30 of an existing €100 receipt linked to a €60 dinner leaves
€30 personal spending, €70 to allocate and the same account balance. Also checked
for a bank import, a second expense on the same receipt, editing and removal.

## Parity checklist

Browser means the workflow was completed in both interfaces. Tests means automated
coverage without a separate browser walkthrough.

- [x] Public, install and auth — browser: landing, tutorials, privacy, terms, registration, failed and successful sign-in, protected route, onboarding, sign-out confirmation, offline start. Tests: session creation, expiry and sign-out on the server.
- [x] Shell and Settings — browser: navigation, grouped More, owner-only banking, currency, timezone, budget month, language, interface choice, legal links, sign out. Tests: blocked storage, versioned preference, focus and keyboard behavior.
- [x] Dashboard — browser: balances by currency, assets, lending and debts, periods, six months, custom dates, chart exploration, categories, recent and scheduled entries. Tests: history, lending over time, comparisons, budget cycles.
- [x] Activity — browser: search, filters, sort, pages, day totals, bulk event, category, project, edit, reversal. Tests: bulk limits, transfer groups and fees, day totals across pages.
- [x] Add and edit — browser: expense, income, transfer, lending, refund, spread cost, asset purchase, debt payment. Tests: spread income, locks on bank and linked entries.
- [x] Payments — browser: new and existing receipts, imported receipt, partial, several expenses, edit, removal, limit, transfer pairing in different currencies. Tests: combined refund and repayment limits, exact transfer fees, bank direction. Two people editing the same receipt at the same moment was not tested.
- [x] Accounts — browser: create, balance correction, archive, restore, activity link. Tests: restricted deletion, bank mapping, decimals.
- [x] Categories, projects and events — browser: create, reorder view, details, assignment, totals. Tests: rename, archive, restore, deletion rules.
- [x] Regular payments — browser: create, and confirm as paid in Experimental. Tests: due dates and matching.
- [x] Assets and loans — browser: list, history, purchase, payment. Tests: valuation history, depreciation, contributions.
- [x] Banking — browser: layout in both, and connect, return, map, sync, review queue and pairing in Experimental. Tests: owner restriction, cutoff, match, ignore, post, disconnect.

## Remaining limitations

- No physical phone, screen reader or uncoached user has tested this release.
- Live bank sync and the ARM64 image were not run here. CI builds and smoke-tests the image.
- Only previously opened addresses start offline. Financial data always needs the server.
- Installed apps may keep the earlier home-screen icon until the system refreshes it.
- An account added later appears as a step in balance history. See [decision 07](DECISIONS.md).
- Four moderate advisories affect development tools only and need breaking upgrades.
