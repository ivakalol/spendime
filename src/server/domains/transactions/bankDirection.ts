import type pg from 'pg';
import { ApiError } from '../../errors.js';
import { getTransaction } from './repository.js';

export async function correctBankDirection(client: pg.PoolClient, id: string, direction: 'credit' | 'debit') {
  // Sync locks the bank record before touching its ledger entry. Use the same order.
  const links = (await client.query<{ account_id: string | null }>(`
    SELECT l.account_id FROM bank_transactions b
    JOIN bank_account_links l ON l.id=b.bank_account_link_id
    WHERE b.ledger_transaction_id=$1
    ORDER BY b.id FOR UPDATE OF b
  `, [id])).rows;
  const accountId = links.length === 1 ? links[0]!.account_id : null;
  if (!accountId) throw new ApiError(409, 'bank_direction_unavailable', 'Choose a transaction linked to one bank account.');

  const row = (await client.query<{
    kind: string; source_account_id: string | null; destination_account_id: string | null;
  }>(`
    SELECT kind,source_account_id,destination_account_id FROM transactions
    WHERE id=$1 AND voided_at IS NULL AND method='standard' AND NOT is_lending
      AND income_months IS NULL AND kind IN ('income','expense')
    FOR UPDATE
  `, [id])).rows[0];
  if (!row || (row.kind === 'income' ? row.destination_account_id : row.source_account_id) !== accountId)
    throw new ApiError(409, 'bank_direction_unavailable', 'Only a standard bank income or expense can change direction.');

  const kind = direction === 'debit' ? 'expense' : 'income';
  if (row.kind !== kind) {
    const linked = await client.query(`
      SELECT 1 FROM reimbursement_shares WHERE expense_id=$1
      UNION ALL
      SELECT 1 FROM bank_refund_links r JOIN transactions t ON t.id=r.refund_transaction_id
      WHERE r.original_transaction_id=$1 AND t.voided_at IS NULL
      LIMIT 1
    `, [id]);
    if (linked.rowCount) throw new ApiError(409, 'bank_direction_has_repayments', 'Unlink refunds or repayments before changing the direction.');

    await client.query(`
      UPDATE transactions SET kind=$2::transaction_kind,
        source_account_id=CASE WHEN $2='expense' THEN $3::uuid END,
        destination_account_id=CASE WHEN $2='income' THEN $3::uuid END,
        category_id=CASE WHEN EXISTS (SELECT 1 FROM categories c
          WHERE c.id=transactions.category_id AND c.kind::text IN ('both',$2::text)) THEN category_id END,
        category_locked=true
      WHERE id=$1
    `, [id,kind,accountId]);
  }
  // The provider record and its identity stay intact for future syncs.
  return getTransaction(client, id);
}
