import type pg from 'pg';
import type { TransactionWrite } from './model.js';
import { matchedRefundSql } from './spendingLink.js';

export const TRANSACTION_SELECT = `SELECT
  t.id, t.kind, t.method,
  raw.transfer_group_id AS "transferGroupId",raw.recurring_due_on::text AS "recurringDueOn",
  (SELECT income_months FROM transactions WHERE id=t.id) AS "incomeMonths",
  t.source_account_id AS "sourceAccountId",
  t.destination_account_id AS "destinationAccountId",
  t.effective_category_id AS "categoryId", t.asset_id AS "assetId",
  t.liability_id AS "liabilityId", t.recurring_rule_id AS "recurringRuleId",
  t.is_lending AS "isLending",t.loan_borrower AS "loanBorrower",t.loan_due_on::text AS "loanDueOn",t.outstanding_amount AS "outstandingAmount",
  (SELECT remainder_is_income FROM transactions WHERE id=t.id) AS "remainderIsIncome",
  t.reimbursement_allocations AS "reimbursementAllocations",
  CASE WHEN t.kind='income' THEN t.amount
       WHEN t.kind='reimbursement' AND NOT (SELECT remainder_is_income FROM transactions WHERE id=t.id) AND t.reimbursement_allocations<>'[]'
       THEN app.remaining_repayment(t.amount,t.reimbursement_allocations) END AS "availableRepayment",
  t.original_transaction_id AS "originalTransactionId",
  pt.project_id AS "projectId", p.name AS "projectName",
  et.event_id AS "eventId", ev.name AS "eventName",
  CASE WHEN t.kind = 'refund' THEN ${matchedRefundSql} ELSE false END AS "refundMatchedToExpense",
  (SELECT COALESCE(o.description,o.merchant,'Expense') FROM transactions o WHERE o.id=t.original_transaction_id) AS "originalTransactionTitle",
  t.reimbursed_amount AS "reimbursedAmount", CASE WHEN t.is_lending THEN t.outstanding_amount ELSE t.spending_amount END AS "netExpenseAmount",
  CASE WHEN t.kind='expense' THEN greatest(0,t.amount-t.reimbursed_amount-app.bank_refunded(t.user_id,t.id)) END AS "repaymentCapacity",
  t.amount, t.currency,
  to_char(t.occurred_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "occurredAt",
  (SELECT CASE WHEN (t.occurred_at AT TIME ZONE (SELECT timezone FROM users WHERE id=t.user_id))::date=bt.occurred_on
      OR t.occurred_at=(bt.occurred_on+time '12:00:00') AT TIME ZONE 'UTC'
      THEN bt.occurred_on::text ELSE NULL END
    FROM bank_transactions bt WHERE bt.ledger_transaction_id=t.id ORDER BY bt.occurred_on LIMIT 1) AS "bankOccurredOn",
  EXISTS(SELECT 1 FROM bank_transactions bt WHERE bt.ledger_transaction_id=t.id) AS "bankSynced",
  t.description, t.merchant, t.category_locked AS "categoryLocked",
  t.amortization_start AS "amortizationStart",
  t.amortization_end AS "amortizationEnd",
  CASE WHEN t.kind='expense' AND t.method='amortized'
    THEN round(t.spending_amount/(t.amortization_end-t.amortization_start+1),6)
    ELSE t.daily_impact END AS "dailyImpact",
  t.voided_at AS "voidedAt", t.void_reason AS "voidReason",
  t.created_at AS "createdAt", t.updated_at AS "updatedAt"`;

const transactionSource = `FROM transaction_spending t
  JOIN transactions raw ON raw.id=t.id
  LEFT JOIN project_transactions pt ON pt.transaction_id = t.id AND pt.user_id = t.user_id
  LEFT JOIN projects p ON p.id = pt.project_id AND p.user_id = pt.user_id AND p.currency = pt.currency
  LEFT JOIN event_transactions et ON et.transaction_id = t.id AND et.user_id = t.user_id
  LEFT JOIN events ev ON ev.id = et.event_id AND ev.user_id = et.user_id`;

export interface TransactionFilters {
  limit: number;
  offset: number;
  from: string | undefined;
  to: string | undefined;
  accountId: string | undefined;
  categoryId: string | undefined;
  kind: string | undefined;
  search?: string | undefined;
  uncategorized?: boolean;
  lending?: boolean | undefined;
  currency?: string | undefined;
  spendingLinkable?: boolean | undefined;
  repaymentFor?: string | undefined;
  assetId: string | undefined;
  liabilityId: string | undefined;
  includeVoided: boolean;
  dayTotals?: boolean;
  sortSql: string;
  directionSql: 'ASC' | 'DESC';
}

export async function listTransactions(client: pg.PoolClient, filters: TransactionFilters) {
  const conditions = ['($1::boolean OR t.voided_at IS NULL)'];
  const values: unknown[] = [filters.includeVoided];
  const add = (sql: string, value: unknown) => {
    values.push(value);
    conditions.push(sql.replace('?', `$${values.length}`));
  };
  if (filters.from) add('t.occurred_at >= ?::timestamptz', filters.from);
  if (filters.to) add('t.occurred_at < ?::timestamptz', filters.to);
  if (filters.accountId) {
    values.push(filters.accountId, filters.accountId);
    conditions.push(
      `(t.source_account_id = $${values.length - 1}::uuid OR t.destination_account_id = $${values.length}::uuid)`,
    );
  }
  if (filters.categoryId) add('t.effective_category_id = ?::uuid', filters.categoryId);
  // Mirror canAssignCategory before counting and paginating, including the voided override.
  if (filters.uncategorized) {
    conditions.push(`t.effective_category_id IS NULL AND t.voided_at IS NULL
      AND NOT t.is_lending AND t.kind NOT IN ('transfer', 'reimbursement')`);
  }
  if (filters.lending) conditions.push('t.is_lending');
  if (filters.currency) add('t.currency = ?', filters.currency);
  if (filters.repaymentFor) {
    add(`t.voided_at IS NULL AND (t.kind='income' OR (
      t.kind='reimbursement' AND NOT (SELECT remainder_is_income FROM transactions WHERE id=t.id) AND jsonb_array_length(t.reimbursement_allocations) BETWEEN 1 AND 99
      AND app.remaining_repayment(t.amount,t.reimbursement_allocations)>0
      AND NOT EXISTS (SELECT FROM jsonb_array_elements(t.reimbursement_allocations) a
        WHERE (a->>'expenseId')::uuid=?::uuid)))`, filters.repaymentFor);
  }
  if (filters.spendingLinkable) {
    conditions.push(`t.voided_at IS NULL AND NOT t.is_lending
      AND (t.kind = 'expense' OR (t.kind = 'refund' AND NOT ${matchedRefundSql}))`);
  }
  if (filters.search) add("concat_ws(' ',t.description,t.merchant,t.loan_borrower) ILIKE ?", '%' + filters.search.replace(/[\\%_]/g, match => '\\' + match) + '%');
  if (filters.kind==='income') conditions.push(`(t.kind='income' OR (raw.remainder_is_income
    AND app.remaining_repayment(t.amount,t.reimbursement_allocations)>0))`);
  else if (filters.kind) add('t.kind = ?::transaction_kind', filters.kind);
  if (filters.assetId) add('t.asset_id = ?::uuid', filters.assetId);
  if (filters.liabilityId) add('t.liability_id = ?::uuid', filters.liabilityId);
  const filterValues = [...values];
  values.push(filters.limit, filters.offset);
  const result = await client.query(
    `${TRANSACTION_SELECT}, count(*) OVER()::integer AS "totalCount"
     ${transactionSource} WHERE ${conditions.join(' AND ')}
     ORDER BY ${filters.sortSql} ${filters.directionSql}, t.id ${filters.directionSql}
     LIMIT $${values.length - 1} OFFSET $${values.length}`,
    values,
  );
  const total = result.rows[0]?.totalCount ?? 0;
  const items = result.rows.map(({ totalCount: _, ...row }) => row);
  if (!filters.dayTotals || items.length === 0) return { items, total };

  // A day can continue on the next page, so total it from every matching entry.
  const instants = items.map(item => String(item.occurredAt)).sort();
  const day = `(t.occurred_at AT TIME ZONE (SELECT timezone FROM users WHERE id=t.user_id))::date`;
  const bind = (value: unknown) => `$${filterValues.push(value)}`;
  const account = filters.accountId ? `${bind(filters.accountId)}::uuid` : null;
  const change = account
    ? `CASE WHEN t.destination_account_id=${account} THEN t.amount ELSE -t.amount END`
    : `CASE WHEN t.source_account_id IS NOT NULL AND t.destination_account_id IS NOT NULL THEN 0
        WHEN t.destination_account_id IS NOT NULL THEN t.amount ELSE -t.amount END`;
  const days = await client.query(`SELECT ${day}::text AS day,t.currency,sum(${change})::numeric AS amount
    ${transactionSource} WHERE ${conditions.join(' AND ')} AND t.voided_at IS NULL
      AND t.occurred_at >= ${bind(instants[0])}::timestamptz-interval '2 days'
      AND t.occurred_at < ${bind(instants.at(-1))}::timestamptz+interval '2 days'
    GROUP BY 1,2 ORDER BY 1 DESC,2`, filterValues);
  return { items, total, days: days.rows };
}

export async function getTransaction(client: pg.PoolClient, id: string): Promise<any | undefined> {
  return (await client.query(`${TRANSACTION_SELECT} ${transactionSource} WHERE t.id = $1`, [id])).rows[0];
}

export async function insertTransaction(
  client: pg.PoolClient, userId: string, input: TransactionWrite,
): Promise<any> {
  const result = await client.query<{ id: string }>(
    `INSERT INTO transactions (
       user_id, kind, method, source_account_id, destination_account_id,
       category_id, asset_id, liability_id, recurring_rule_id, amount, currency,
       occurred_at, description, merchant, amortization_start, amortization_end, original_transaction_id, reimbursement_allocations, is_lending, loan_borrower, loan_due_on, income_months,remainder_is_income
     ) VALUES (
       $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23
     ) RETURNING id`,
    [
      userId, input.kind, input.method, input.sourceAccountId, input.destinationAccountId,
      input.categoryId, input.assetId, input.liabilityId, input.recurringRuleId,
      input.amount, input.currency, input.occurredAt, input.description, input.merchant,
      input.amortizationStart, input.amortizationEnd, input.originalTransactionId ?? null, JSON.stringify(input.reimbursementAllocations ?? []), input.isLending ?? false, input.loanBorrower ?? null, input.loanDueOn ?? null, input.incomeMonths ?? null,input.remainderIsIncome ?? false,
    ],
  );
  return getTransaction(client, result.rows[0]!.id);
}

export async function updateTransaction(
  client: pg.PoolClient, id: string, input: TransactionWrite,
): Promise<any | undefined> {
  const result = await client.query<{ id: string }>(
    `UPDATE transactions SET
       method = $2, source_account_id = $3, destination_account_id = $4,
       category_id = $5, asset_id = $6, liability_id = $7, recurring_rule_id = $8,
       amount = $9, currency = $10, occurred_at = $11, description = $12,
       merchant = $13, amortization_start = $14, amortization_end = $15, kind = $16, original_transaction_id = $17, reimbursement_allocations = $18, is_lending = $19, loan_borrower = $20, loan_due_on = $21, income_months = $22,remainder_is_income=$23,
       recurring_due_on = CASE
         WHEN recurring_rule_id = $8::uuid AND $16::transaction_kind IN ('expense','income','transfer') AND NOT $19::boolean
         THEN recurring_due_on
       END
     WHERE id = $1 AND voided_at IS NULL RETURNING id`,
    [
      id, input.method, input.sourceAccountId, input.destinationAccountId,
      input.categoryId, input.assetId, input.liabilityId, input.recurringRuleId,
      input.amount, input.currency, input.occurredAt, input.description, input.merchant,
      input.amortizationStart, input.amortizationEnd, input.kind, input.originalTransactionId ?? null, JSON.stringify(input.reimbursementAllocations ?? []), input.isLending ?? false, input.loanBorrower ?? null, input.loanDueOn ?? null, input.incomeMonths ?? null,input.remainderIsIncome ?? false,
    ],
  );
  return result.rows[0] ? getTransaction(client, id) : undefined;
}

// User reversals must detach bank records. Sync and pairing manage their own links.
export async function reverseTransaction(client:pg.PoolClient,id:string,reason:string|null) {
  const target=(await client.query('SELECT transfer_group_id FROM transactions WHERE id=$1 AND voided_at IS NULL',[id])).rows[0];
  if (!target) return false;
  const group=target.transfer_group_id;
  const ids=group ? (await client.query('SELECT id FROM transactions WHERE transfer_group_id=$1 ORDER BY id',[group])).rows.map(r=>r.id) : [id];
  await client.query('SELECT id FROM bank_transactions WHERE ledger_transaction_id=ANY($1::uuid[]) ORDER BY id FOR UPDATE',[ids]);
  if (group) await client.query('DELETE FROM bank_transfer_pairs WHERE id=$1',[group]);
  await client.query(`UPDATE bank_transactions SET ledger_transaction_id=NULL,match_status='ignored',review_reason=NULL
    WHERE ledger_transaction_id=ANY($1::uuid[])`,[ids]);
  for (const entry of ids) {
    const reversed=await voidTransaction(client,entry,reason);
    if (!reversed && entry===id) return false;
  }
  return true;
}

export async function voidTransaction(
  client: pg.PoolClient, id: string, reason: string | null,
): Promise<boolean> {
  const result = await client.query(
    `UPDATE transactions SET voided_at = now(), void_reason = $2
     WHERE id = $1 AND voided_at IS NULL`,
    [id, reason],
  );
  if (result.rowCount === 1) {
    await client.query(
      'UPDATE asset_contributions SET voided_at = now() WHERE transaction_id = $1 AND voided_at IS NULL',
      [id],
    );
  }
  return result.rowCount === 1;
}
