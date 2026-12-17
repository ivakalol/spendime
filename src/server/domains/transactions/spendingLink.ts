import type pg from 'pg';
import { canAssignSpendingGroup } from '../../../shared/transactionAssignment.js';
import { ApiError } from '../../errors.js';

export const matchedRefundSql = `EXISTS (
  SELECT 1 FROM bank_refund_links r WHERE r.refund_transaction_id = t.id AND r.user_id = t.user_id
)`;

interface AssignmentRow {
  kind: string;
  currency: string;
  isLending: boolean;
  voidedAt: Date | null;
  hasDestination: boolean;
  refundMatchedToExpense: boolean;
}

export async function lockTransactionsForAssignment(client: pg.PoolClient, ids: string[]) {
  const { rows } = await client.query<AssignmentRow>(
    `SELECT t.kind, t.currency, t.is_lending AS "isLending", t.voided_at AS "voidedAt",
       t.destination_account_id IS NOT NULL AS "hasDestination",
       CASE WHEN t.kind = 'refund' THEN ${matchedRefundSql} ELSE false END AS "refundMatchedToExpense"
     FROM transactions t WHERE t.id = ANY($1::uuid[]) ORDER BY t.id FOR UPDATE OF t`,
    [ids],
  );
  if (rows.length !== ids.length) {
    throw new ApiError(404, 'not_found', 'The requested resource was not found.');
  }
  return rows;
}

export function requireSpendingLinksAllowed(transactions: AssignmentRow[], ineligibleCode: string) {
  if (!transactions.every(canAssignSpendingGroup)) {
    throw new ApiError(409, ineligibleCode, 'Choose an active expense or a separately recorded refund.');
  }
}

export async function lockSpendingTransaction(
  client: pg.PoolClient, id: string, linking: boolean, ineligibleCode: string,
) {
  const transactions = await lockTransactionsForAssignment(client, [id]);
  if (linking) requireSpendingLinksAllowed(transactions, ineligibleCode);
  return transactions[0]!;
}
