# Spendime interface review

This review records the initial rollout. The screenshots use the original names.
Experimental in this record became **New**. Classic became **Old** and was removed.
Today's default, also called Experimental, is described in [the redesign](EXPERIMENTAL_REDESIGN.md).
See [Interface preference](frontend.md#interface-preference) for current behavior.

## Audit and implementation priorities

This is a heuristic walkthrough of the authenticated app and its code, not a usability study with participants. I used the repository's fictional owner fixtures in Chrome at 1440 × 960 and 390 × 844 with a fixed date of October 19, 2026. I exercised periods, entry, navigation, filtering, bulk selection, editors, bank country selection, a rejected match, language and custom month controls. Projects and events start empty in this fixture. The disabled completion control correctly blocks unfinished bank review.

| Priority | Observed friction | Planned change and acceptance check |
| --- | --- | --- |
| P0 | A redesign affects every signed-in route and the dialogs portal outside the app root. Profile preferences sync across devices. | Keep one route tree, query client, API and form submission path. Scope shell and portal styling, key the choice by local user ID, default to Classic, retain pending Settings edits and compare Classic screenshots. |
| P1 | The 390px ledger is 2421px tall for nine rows. Two expenses fill the first screen. Five repeated actions compete with each amount. Desktop opens six filters by default. | Keep type shortcuts, filter summary and selection handy. Expand a specific row for assignments, payback, editing and reversal. Keep status, net amount and transfer direction visible. |
| P1 | Only Expense and Income are fully visible in the phone entry rail. Transfer is seventh. The dashboard and ledger duplicate Add even with a persistent launcher. | One global launcher, three visible common modes, all advanced types in a labeled picker, explicit account and currency context, clear save feedback. |
| P1 | Mobile overview is 2758px tall. Charts start below the fold. The comparison dates run together. Recent rows do not lead to their period. Manage is the only active-account action. | Compress the period controls and totals, group live balance separately from period flows, show recent records and trend early, carry dates and account/category filters into the ledger. Preserve currency boundaries and exact values. |
| P2 | Eight unrelated destinations share More. Sign out has more emphasis than Settings. Bank setup precedes existing connections. Review items appear below initial import choices. | Group tasks, expose owner-only bank review next to accounts, tuck setup away for connected users, link directly to the review queue. Preserve authorization and confirmation steps. |
| P2 | New project appears twice in the empty state. A project budget looks like a spending event in navigation. Asset history has no explicit affordance. Schedules repeat the reminder warning. Category order matters during entry. | Distinguish budgeting and event tracking, link related tools, expose asset history, sort upcoming reminders, preserve template semantics and reordering. |
| P2 | Large repeated cards and headings consume phone space. Language, reporting settings and profile use different save behaviors. | Use compact section headings, grouped lists, clear device-only controls, visible keyboard focus, sticky sheet actions, safe-area padding, a 320px and Bulgarian pass. |

Retain setup for first use, retriable query errors, explicit empty states, inline form errors, loading locks, offline guard, chart tables, focus trapping and reduced motion. Verify the common returning-user paths with a writable disposable database. Do not connect real banks or touch a deployed instance.

## Review the result

[Open the screenshot comparison](experimental-screens/index.html) in a browser. Choose a screen and viewport. The gallery pairs the original interface with Experimental using the same read-only fixture and time. The two additional production captures use the writable demo, with different records. The Settings baseline predates the new selector.

On the running preview, open **Settings → Interface → Experimental**. On a phone, start with **More → Settings**. Select **Classic** to return. The choice is immediate and independent of Save preferences. It lives in browser storage under `spendime.interface.<user ID>`. Clearing site data resets the choice. A browser or standalone installation with its own storage chooses independently. Storage denial shows a temporary-choice warning. A fresh sign-in in another user account does not inherit the previous user's choice.

The redesign keeps Spendime's ink, warm canvas, teal balance treatment and orange accents. Persistent entry actions leave the page header for the current task. On the 390px sample, the ledger went from roughly two visible transactions to eight, with the same nine records taking about 1,000px instead of 2,421px. The trend now fits on the first phone screen in the English fixture. Account balances stay separate from the selected period, and the details disclosure preserves comparisons, timezone and exclusions.

## Feature parity checklist

Checked items identify retained capabilities. Browser checks exercised representative paths. Shared form code and automated tests cover additional branches. This is not a claim that every possible provider response or destructive action was manually exercised.

- [x] **Overview** retains first-run setup, currency and account creation, day through all-time ranges, custom months, comparison periods, currency-separated balances, cash flows, money lent, assets, liabilities, trends, exact tables, category shares, refunds and activity. The date range and recent entry now open in the ledger.
- [x] **Transactions** retains all type, account, category, date and sort filters, pagination, bulk category and event assignment, edit, reversal, payment methods, schedules, linked and split reimbursements, lending, projects, events and bank transfer pairing. Use the row chevron to expose individual actions.
- [x] **Quick Add** keeps expense, income and transfer directly visible. More entry types offers paid back, money lent, refund, spread cost, asset buy and debt payment. The existing payload, decimals, event and category rules, offline guard and mutation path remain shared.
- [x] **Accounts and categories** keep add, edit, ordering for categories, archive, restore, permanent deletion safeguards and balance adjustments. Account and category names or activity links lead to prefiltered records.
- [x] **Banking** retains the owner check, availability states, institution search, authorization, account linking, sync, reconnect, removal and reconciliation. The queue includes matching, posting, start-from-today, changed item review and initial review completion. Connected users can expand Connect a bank.
- [x] **Projects and events** keep create, edit, budget totals, archive controls where supported, existing transaction pickers, unlinking, pagination and event breakdowns. Cross-links distinguish planning a budget from grouping spending.
- [x] **Assets and debts** retain classification, contributions, valuations, corrections, history, archiving, debt editing, cancellation and related entry types. Debts also surface due dates and the money lent view.
- [x] **Regular payments** retain create, edit and pause. Active schedules appear in due-date order and remain reminders.
- [x] **Settings and session** retain profile, language, reporting currency, timezone, custom month, privacy links, logout confirmation, session expiry and protected routes. Both interfaces share the same React Query cache and unchanged server, database and authentication code.
- [x] **Responsive behavior** retains safe-area spacing, browser and standalone launch paths, keyboard focus handling, Escape, reduced motion and offline status. Experimental dialogs receive the same scope as the shell through React context.

## Verification record

| Check | Result |
| --- | --- |
| `npm test` | 367 passed in 44 files, including PostgreSQL integration tests on a disposable container. Six new tests cover switching, user isolation, unavailable storage, transfer validation, ledger actions, and creation on populated lists. jsdom printed a non-failing scrollTo warning. |
| `npm run typecheck` and `npm run build` | Passed. Production client and service worker built locally. |
| Chrome baseline against Classic | For 390 × 844 and 1440 × 960, all eleven non-Settings page captures matched pixel-for-pixel. Desktop Quick Add and phone More matched. Phone Quick Add differed by one pixel. Settings changed intentionally. |
| Browser workflows | Chrome and WebKit exercised the login boundary, owner gate, pending Settings edits, switching, account and category filtering, recent activity, project and event linking dialogs, debt, schedule and asset controls. Chrome created a €12.34 entry in Experimental, edited it to €19.15 in Classic, then reversed it in Experimental and confirmed the starting balance. |
| Storage and PWA | Three fresh launches of the same Chrome profile returned Classic, Experimental and Classic. A separate profile stayed Classic. Chrome reported no installability errors. The service worker controlled the page, offline entry was disabled, and the WebKit test exercised the legacy standalone launch signal. |
| Language and accessibility | English and Bulgarian literal coverage passed. Screenshots include 320, 390, 768, 1280 and 1440px checks. Automated axe checks on overview, accounts, ledger, reconciliation, assets, debts, schedules and settings reported no violations of the tested WCAG A/AA rules on the sampled states. |
| Scope limits | WebKit used an iPhone 13 viewport and temporary local HTTPS because production headers upgrade HTTP subresources there. No physical iPhone, installed home-screen session, VoiceOver session, live bank or real customer data was used. No participant research was conducted. |

For a repeatable read-only demo, run `node scripts/preview-fixtures.mjs --banking` and open [the local fixture](http://127.0.0.1:5175/app). The repository's fixture contains fixed October 2026 records. Select Year or browse to October 2026 to see the sample spending. Writes are intentionally rejected in that fixture. The separate writable preview uses the normal application and a disposable PostgreSQL container. Do not enter real information in either demo.
