import type pg from 'pg';
import { ApiError } from '../../errors.js';
import { requireRow } from '../../routes/helpers.js';
import { createTransaction } from '../transactions/service.js';
import { getRule } from './repository.js';

export const cadenceSql = `CASE interval_unit
  WHEN 'day' THEN make_interval(days => interval_count)
  WHEN 'week' THEN make_interval(weeks => interval_count)
  WHEN 'month' THEN make_interval(months => interval_count)
  WHEN 'year' THEN make_interval(years => interval_count)
END`;

export const minimumDaysSql = `interval_count * CASE interval_unit
  WHEN 'day' THEN 1 WHEN 'week' THEN 7 WHEN 'month' THEN 28 WHEN 'year' THEN 365
END`;

type Payment = { transactionId: string } | { occurredAt: string; sourceAccountId: string };

export async function payOccurrence(
  client: pg.PoolClient, userId: string, ruleId: string, dueOn: string, payment: Payment,
) {
  // Serialize retries and concurrent attempts before creating any ledger entry.
  requireRow((await client.query('SELECT id FROM recurring_rules WHERE id=$1 FOR UPDATE', [ruleId])).rows[0]);
  const rule = requireRow(await getRule(client, ruleId));
  const paid = (await client.query<{ id: string }>(`
    SELECT t.id FROM transactions t JOIN users u ON u.id=t.user_id
    WHERE t.recurring_rule_id=$1 AND t.voided_at IS NULL
      AND COALESCE(t.recurring_due_on, (t.occurred_at AT TIME ZONE u.timezone)::date)=$2::date
  `, [ruleId, dueOn])).rows[0];
  if (paid) {
    if ('transactionId' in payment && payment.transactionId !== paid.id) {
      throw new ApiError(409, 'occurrence_already_paid', 'This occurrence already has a payment.');
    }
    return paid;
  }

  const valid = ['expense','income','transfer'].includes(rule.kind) && rule.isActive && (await client.query(`
    SELECT 1 FROM recurring_rules
    CROSS JOIN LATERAL generate_series(0, ($2::date - next_due_on) / (${minimumDaysSql})) AS step
    WHERE id=$1 AND (ends_on IS NULL OR ends_on >= $2::date)
      AND (next_due_on + (${cadenceSql}) * step)::date=$2::date
    LIMIT 1
  `, [ruleId, dueOn])).rowCount;
  if (!valid) throw new ApiError(409, 'invalid_occurrence', 'This date is outside the payment schedule.');

  const transactionId = 'transactionId' in payment ? payment.transactionId : (
    await createTransaction(client, userId, {
      kind: rule.kind, method: 'recurring', sourceAccountId: rule.kind==='income'?null:payment.sourceAccountId,
      destinationAccountId: rule.kind==='income'?payment.sourceAccountId:rule.destinationAccountId, categoryId: rule.categoryId, recurringRuleId: ruleId,
      amount: rule.amount, currency: rule.currency, occurredAt: payment.occurredAt,
      description: rule.name, merchant: null, assetId: null, liabilityId: null,
      amortizationStart: null, amortizationEnd: null,
    })
  ).id;
  const linked = (await client.query<{ id: string }>(`
    UPDATE transactions SET recurring_rule_id=$2, recurring_due_on=$3::date, method='recurring'
    WHERE id=$1 AND user_id=$4 AND kind=$7 AND (kind<>'transfer' OR (source_account_id=$8 AND destination_account_id=$9)) AND NOT is_lending AND voided_at IS NULL
      AND amount=$5 AND currency=$6
      AND ((recurring_rule_id IS NULL AND method='standard') OR
        (recurring_rule_id=$2 AND recurring_due_on IS NULL))
    RETURNING id
  `, [transactionId, ruleId, dueOn, userId, rule.amount, rule.currency,rule.kind,rule.sourceAccountId,rule.destinationAccountId])).rows[0];
  if (!linked) throw new ApiError(409, 'invalid_occurrence_payment', 'Choose an available expense with the same amount and currency.');
  return linked;
}
