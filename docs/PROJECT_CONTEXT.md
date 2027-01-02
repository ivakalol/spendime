# Spendime product context

## Who it serves

The creator and a small circle of friends use Spendime today. The immediate
goal is to finish the self-hosted experience so a friend can use it without
the creator explaining where features live or how amounts were calculated.
Polish the frontend, clarify dashboards and make transaction details and
corrections easier to find. Show the common action first and reveal advanced
options when relevant.

The long-term goal is a publicly available phone app that stores all user
data on the device and works without a Raspberry Pi. That transition is
future work. Continue supporting the current server and PostgreSQL while
the group uses them. No mobile framework or migration path has been chosen
in this plan.

Spendime helps people answer three different questions. How much money moved
through my accounts? What did this period cost me? How are my assets and debts
changing? One transaction can affect each answer differently.

The repository supports a self-hosted web app and installable PWA. Public
pages introduce the product and tutorials. Signed-in users manage their own
records under `/app`. Manual entry works independently of bank access.
Banking is restricted to one configured owner per deployment.

## Examples to preserve

| Scenario | Expected behavior |
|---|---|
| An account shows EUR 100 and the user confirms EUR 94 | Record one EUR 6 Unrecorded expense. Preserve opening balance. Reject a stale expected balance. |
| A EUR 90 receipt is spread over three months | One receipt affects cash. Each period gets EUR 30 in allocated income. |
| A EUR 20 credit is linked to a EUR 70 purchase | Keep the credit. Treat it as a refund. The two entries together represent EUR 50 net spending. |
| A bank debit of EUR 102 pairs with a EUR 100 credit | Require confirmation of the EUR 2 fee. Only the fee counts as spending. Reverse the group together. |
| Accounts hold EUR 80 and USD 40 | Show separate totals. Changing reporting currency leaves both amounts intact. |
| A budget month starts on day 31 | Clamp February's boundary to its last day. Recompute the March boundary independently. |

Use the profile timezone for reporting. Distinguish planned recurring occurrences
from recorded payments, staged bank data from posted entries, and contributions
from market gains. Projects and events group transactions for analysis.

See [financial API](api.md), [banking behavior](banking-integration.md) and
[architecture](project-structure.md). Check [current state](CURRENT_STATE.md)
for verification limits and [roadmap](ROADMAP.md) for future work.
