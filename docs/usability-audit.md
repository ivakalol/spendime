# First-time usability review

31 December 2026 · Source review of routes, navigation, controls and user-facing
copy at `b652b47`. These are predicted friction points. No live walkthrough,
visual accessibility test or user study was performed. Start with the first
five rows, then test with a friend before redesigning the rest.

## Highest priority

| Where | Friction and proposed change |
|---|---|
| First session | Connect the existing setup steps into one task. Create a cash account, add a purchase, then highlight the changed balance and spending total. Keep setup skippable. |
| Overview and periods | “Month” normally means a calendar month but defaults to rolling 30 days. Label it “Last 30 days” or “Budget month” as appropriate. Show exact dates beside the selector. |
| Dashboard and charts | Current balance, period cash flow and spread cost answer different questions. Label each time basis. Make every total open its contributing entries with matching filters. Flag when recent activity includes other currencies. |
| Transactions | Put a short explanation at the top of each entry. For a €60 dinner with €20 repaid, show “Paid €60 · Got back €20 · Your share €40.” Group edit, link and reversal actions below. |
| Regular payments | “Template mode” needs translation into everyday language. Say “Reminds you when due. Confirm each payment.” Give paused rules a visible Resume action. |

## Daily tasks

| Where | Proposed change |
|---|---|
| Navigation and both interfaces | Put Help in More. Link directly from screens to relevant tutorials. Use consistent names across both shells. Replace New/Old with descriptive previews in Settings. |
| Quick Add | Keep amount, account and category prominent. Use “I paid”, “I received” and “Between my accounts” with examples under more types. Offer account creation in place when blocked. |
| Spread cost and income | Replace mental arithmetic with a preview of cash today and allocation per period. Offer months alongside expected use in days. |
| Search, filters and bulk assignment | Keep applied filters visible as removable chips. Show what can be changed for the selected entries and why an action is unavailable. |
| Refunds, lending and repayments | Ask “Store refund, someone paid you back, or new income?” Show the original expense, remaining amount and effect of splitting a payment before saving. |
| Transfers and reversals | Preview both account changes and any fee. Replace generic confirmation with the actual amounts being reversed and explain what happens to imported records. |
| Accounts | Distinguish opening balance from correcting today's balance. Preview the resulting Unrecorded income or expense before saving. Explain archive versus deletion. |
| Categories | Explain what happens to existing entries before archive or deletion. Make reordering discoverable from the category picker. |
| Projects and Events | Offer one choice at creation. “Set a spending limit” leads to a project. “Group purchases, like a trip” leads to an event. Explain how refunds affect totals. |
| Scheduled payments | Put “Already recorded?” beside confirmation. Show likely matching entries before creating another payment. |

## Other screens

| Where | Proposed change |
|---|---|
| Assets | Illustrate contributed money versus current value and gain. Label estimates and show when the last valuation was entered. |
| Debts and loans | Separate “I owe” from “Owed to me”. Preview principal and interest for a payment and explain which amount reduces the debt. |
| Bank connections | Lead with connection status, last successful import and next action. Move provider terminology into details. Explain bank balance versus recorded balance. |
| Bank reconciliation | Label the navigation item “Review bank imports”. Compare records side by side. Explain the effect of matching, ignoring or adding, including the history cutoff. |
| Settings | Group account-wide and device-only preferences. Explain that reporting currency does not convert balances. Clarify which changes save immediately. |
| Public home and gallery | Lead with one concrete purchase-to-dashboard example. Mark interactive controls and illustrative previews distinctly. |
| Tutorial list and articles | Offer a first-use sequence beside search. End each guide with a direct link to the relevant screen. |
| Registration and login | Keep password rules visible while typing. Provide a clear recovery route for someone who forgets their password. |
| Privacy and terms | Add a short plain-language summary of current hosting, data access and contact options above the full text. |
| Offline, errors and missing pages | Explain what is unavailable, preserve unsaved input where feasible and offer retry or a route back to the signed-in overview. |

## Quick validation

Give a friend fictional amounts and no feature names. Ask them to start with
€100 cash, pay €60 for dinner, record €20 returned by a friend, and explain
the result. Expect €60 cash left and €40 personal spending. Then ask them to
find the dinner and fix a mistake. Note the first hesitation, any wrong total
and each time help was needed.
