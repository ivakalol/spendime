# Spendime roadmap

The owner set the direction below. The tasks and completion checks are
proposals for turning those priorities into observable improvements.

## Now · Make Spendime understandable without coaching

1. **Polish the interface.** Review Home, Quick Add and Transactions together
   on a phone. Align navigation, labels, spacing and primary actions. Check
   existing shared pages in both interfaces while they remain available.
2. **Make features discoverable.** Ask a friend to add a purchase, find it,
   correct it and locate a less obvious feature such as splitting a repayment.
   Record the first point of confusion. Fix the label, placement or explanation
   and repeat the task with another person.
3. **Explain the numbers.** Make the dashboard period and currency visible.
   Let users trace a total to the entries behind it. Show why a transfer,
   refund or spread amount changes a report. Present relevant corrections
   with their consequences while keeping the common path short.

The first proposed milestone is one complete phone workflow. A friend can
record a purchase, explain its effect on the dashboard and correct it without
help. Start with the existing screens and [design guide](DESIGN_SYSTEM.md).

## Later · Expand access

Broader banking support and scalability are lower priorities. Keep owner-only
access in place for now. Before expanding, define per-user consent, isolation,
disconnect and recovery behavior. Measure actual usage before changing hosting.

## Long term · Public phone app

The goal is to keep all data on the phone and remove the Pi dependency.
Inventory server-owned calculations, authentication and background sync.
Prototype a local ledger against existing financial examples. Decide how
people import existing history, back up data and recover after device loss.
Resolve how banking works with local storage before promising it publicly.
No release date, platform or mobile architecture is committed.
