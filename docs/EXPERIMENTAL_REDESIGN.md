# Spendime Experimental

2 January 2027 · Discovery and direction · Baseline `b652b47`

**Next decision** — Review the [interactive preview](redesign/preview.html) in a browser. Get the owner's approval of the layout and navigation before changing the application. New remains the default. Old still exists. No release, live banking or production work.

[Phone](redesign/home.png) · [Filtered activity](redesign/filtered.png) · [Bulgarian repayment](redesign/repayment.png) · [Desktop](redesign/desktop.png)

## Confirmed in the interview

- Lead with all current account balances. Keep currencies separate. Show balance over time first and let people switch to income and spending.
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

## Delivery checklist

- [x] Phase 1. Baseline map, selected code traces, comparable patterns and initial phone walkthrough. Further route walkthroughs and first-time user observation remain open.
- [x] Phase 2. Interview and interactive design proposal. Approval pending.
- [ ] Phase 3. Inventory isNew consumers, portal styles, AppShell, shared pages and tests. Retire only Old-specific branches. Preserve New and its tests. Keep spendime.interface.<userId> device scope. Map missing, unknown, old, classic, new and historical experimental to New. Reserve a distinct value such as experimental-v2 for explicit opt-in. Test reload, user switching, blocked storage and pending Settings edits. Scope Experimental styles and dialogs. Share routes, queries, auth, financial logic and cache invalidation.
- [ ] Phase 4. Build the dashboard and matching drill-down queries. Accounts → add cash in place → record a purchase → explain changed balance and report → find, edit and reverse. Preview balance corrections and archive effects. Keep filters removable and preserve them when returning from detail. Include bulk assignment and search.
- [ ] Phase 4. Expense → Someone paid me back → enter amount, receiving account and date or link existing → preview → save. Show original, returned, remaining eligible and personal cost separately. Never infer that the full remaining cost is owed. Include partial and multiple receipts, mixed income, splits, lending and merchant refunds. Test duplicate retries, concurrent overpayment, incompatible currencies, cross-user denial, reversal and reports. Trace service, repository, spendingLink and migrations 011–014, 019–021 before edits.
- [ ] Phase 5. Add income, transfers with fee preview, spread cost and income with schedule preview. Offer account and category creation inline. Regular payments → confirm or match an existing entry. Keep planned payments separate from posted ones.
- [ ] Phase 5. Plan → budgets for spending limits or events for grouping. Track → owed to me, loans with interest breakdown, assets with contributions versus valuations. Review bank imports → compare, match, ignore or post. Preserve server owner and runtime gates. Manage → categories, device and profile settings, help.
- [ ] Phase 5. Public examples → tutorials → registration and login → skippable setup. Review recovery options, privacy and terms. Cover feedback, loading, offline, retry, empty and missing routes. Preserve PWA and ARM64 support. Defer local ledger storage.
- [ ] Phase 6. Walk every route in both languages. Test 320, 390, 430, 768 and 1440 px, keyboard, touch, safe areas, long descriptions, large balances, empty profiles, multiple currencies and complex links. Run focused Vitest, client suite, typecheck, build and full suite with restricted disposable PostgreSQL per [agent instructions](../AGENTS.md). Update affected guides and current state when behavior changes.

## Evidence and handoff

Baseline production build passed. Headless Chrome served the built client through intercepted requests with fictional data. Inspected New overview, dinner detail and Quick Add. No server, database or provider was used for this walkthrough. This is a design review, not a usability study.

The standalone preview uses synthetic integer cents in memory. Refresh to reset. Chrome exercised five widths, both languages and all periods, category filtering, the USD empty period, adding and undoing a purchase and both repayment paths. Try Dining → Dinner with Mira → record €20 → link Mira's existing €15. Expect €60 paid, €35 returned and €25 personal spending. Only the new €20 increases cash. The demo limits dates and examples, and More is a proposed menu. No persistence, production validation, full editing or backend verification is implied.

For an uncoached test start with €100 cash, spend €60, receive €20 back and ask the participant to explain €60 cash and €40 spending. Ask them to correct the receipt and reverse it. Record first hesitation and any incorrect interpretation.
