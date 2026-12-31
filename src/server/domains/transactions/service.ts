import type pg from 'pg';
import { canAssignCategory, transactionCategoryKind } from '../../../shared/transactionAssignment.js';
import { ApiError } from '../../errors.js';
import { requireRow } from '../../routes/helpers.js';
import type { TransactionWrite } from './model.js';
import { getTransaction, insertTransaction, updateTransaction } from './repository.js';
import { lockTransactionsForAssignment } from './spendingLink.js';

async function validateReferences(
  client: pg.PoolClient,
  input: TransactionWrite,
  current?: TransactionWrite,
): Promise<void> {
  const accountIds = [...new Set([input.sourceAccountId, input.destinationAccountId].filter(Boolean))];
  if (accountIds.length) {
    const accounts = await client.query<{ id: string; currency: string; is_archived: boolean }>(
      'SELECT id, currency, is_archived FROM accounts WHERE id = ANY($1::uuid[])',
      [accountIds],
    );
    const existingAccountIds = new Set(
      [current?.sourceAccountId, current?.destinationAccountId].filter(Boolean),
    );
    if (accounts.rowCount !== accountIds.length ||
        accounts.rows.some((row) =>
          row.currency !== input.currency || (row.is_archived && !existingAccountIds.has(row.id)))) {
      throw new ApiError(404, 'related_resource_not_found', 'A related resource was not found.');
    }
  }
  // The database takes a linked repayment's category from its original expense.
  if (input.categoryId && !input.originalTransactionId && !input.reimbursementAllocations?.length) {
    const result = await client.query<{ kind: string; is_archived: boolean }>(
      'SELECT kind, is_archived FROM categories WHERE id = $1', [input.categoryId]);
    const category = result.rows[0];
    const expected = input.kind === 'income' ? 'income' : ['expense','refund','reimbursement'].includes(input.kind) ? 'expense' : null;
    if (!category || (category.is_archived && input.categoryId !== current?.categoryId) ||
        (expected && ![expected, 'both'].includes(category.kind))) {
      throw new ApiError(404, 'related_resource_not_found', 'A related resource was not found.');
    }
  }
  if (input.assetId) {
    const result = await client.query<{currency:string;is_archived:boolean}>(
      'SELECT currency,is_archived FROM assets WHERE id=$1',[input.assetId]);
    const asset=result.rows[0];
    if(!asset||(asset.is_archived&&input.assetId!==current?.assetId)||asset.currency!==input.currency)
      throw new ApiError(404,'related_resource_not_found','A related resource was not found.');
  }
  if (input.liabilityId) {
    const result = await client.query<{currency:string;status:string}>(
      'SELECT currency,status FROM liabilities WHERE id=$1',[input.liabilityId]);
    const liability=result.rows[0];
    if(!liability||(liability.status==='cancelled'&&input.liabilityId!==current?.liabilityId)||liability.currency!==input.currency)
      throw new ApiError(404,'related_resource_not_found','A related resource was not found.');
  }
  if (input.recurringRuleId) {
    const result=await client.query('SELECT id FROM recurring_rules WHERE id=$1 AND is_active',[input.recurringRuleId]);
    if(!result.rows[0]&&input.recurringRuleId!==current?.recurringRuleId)
      throw new ApiError(404,'related_resource_not_found','A related resource was not found.');
  }
}

export async function createTransaction(
  client: pg.PoolClient, userId: string, input: TransactionWrite,
): Promise<any> {
  await validateReferences(client, input);
  const transaction = await insertTransaction(client, userId, input);
  if (input.kind === 'asset_purchase') {
    await client.query(
      `INSERT INTO asset_contributions
        (user_id, asset_id, transaction_id, amount, currency, contributed_at, note)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [userId, input.assetId, transaction.id, input.amount, input.currency,
        input.occurredAt, input.description],
    );
    return getTransaction(client, transaction.id);
  }
  return transaction;
}

export async function editTransaction(
  client: pg.PoolClient, id: string, input: TransactionWrite,
): Promise<any | undefined> {
  const current = await getTransaction(client, id);
  if (!current) return undefined;
  if (current.voidedAt) throw new ApiError(409, 'transaction_voided', 'A voided transaction cannot be edited.');
  const convertingToTransfer = current.kind === 'expense' && input.kind === 'transfer';
  if ((current.recurringDueOn || current.transferGroupId) && !(await client.query(
    'SELECT 1 FROM transactions WHERE id=$1 AND amount=$2 AND currency=$3 AND kind=$4 AND recurring_rule_id IS NOT DISTINCT FROM $5',
    [id,input.amount,input.currency,input.kind,input.recurringRuleId])).rowCount)
    throw new ApiError(409,'locked_payment','Reverse the linked payment before changing its amount or type.');
  if ((current.bankSynced || current.transferGroupId) && (input.currency!==current.currency ||
      input.amount.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/,'') !== current.amount.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/,'') ||
      current.sourceAccountId!==input.sourceAccountId || (!convertingToTransfer && current.destinationAccountId!==input.destinationAccountId))) {
    throw new ApiError(400,'bank_movement_locked','The imported amount and bank account are locked.');
  }
  const reclassifyingReceipt = ['income', 'reimbursement'].includes(current.kind) && ['income', 'reimbursement'].includes(input.kind);
  if (current.kind !== input.kind && !convertingToTransfer && !reclassifyingReceipt) {
    throw new ApiError(409, 'immutable_transaction_kind', 'Transaction kind cannot be changed.');
  }
  if (convertingToTransfer || (input.isLending && !current.isLending)) {
    if (input.method !== 'standard' || input.categoryId || input.assetId || input.liabilityId || input.recurringRuleId || input.amortizationStart || input.amortizationEnd) {
      throw new ApiError(400, 'invalid_transfer_conversion', 'A transfer cannot retain expense categories, schedules or spread-cost dates.');
    }
    const refunds = await client.query(`SELECT 1 FROM bank_refund_links r
      JOIN transactions t ON t.id=r.refund_transaction_id
      WHERE r.original_transaction_id=$1 AND t.voided_at IS NULL LIMIT 1`, [id]);
    if (refunds.rows.length) {
      throw new ApiError(409, 'expense_has_refunds', input.isLending ? 'An expense with linked refunds cannot become money lent.' : 'An expense with linked refunds cannot become a transfer.');
    }
  }
  if (current.kind === 'asset_purchase' && current.assetId !== input.assetId) {
    throw new ApiError(409, 'immutable_asset_reference', 'The purchased asset cannot be changed.');
  }
  await validateReferences(client, input, current);
  const updated = await updateTransaction(client, id, input);
  if (input.kind === 'asset_purchase') {
    await client.query(
      `UPDATE asset_contributions SET amount = $2, currency = $3,
         contributed_at = $4, note = $5
       WHERE transaction_id = $1 AND voided_at IS NULL`,
      [id, input.amount, input.currency, input.occurredAt, input.description],
    );
  }
  return updated ? getTransaction(client, id) : undefined;
}

export async function setTransactionsCategory(client: pg.PoolClient, ids: string[], categoryId: string | null) {
  const category = categoryId === null ? null : requireRow((await client.query<{ kind: 'income' | 'expense' | 'both' }>(
    'SELECT kind FROM categories WHERE id = $1 AND NOT is_archived FOR SHARE', [categoryId],
  )).rows[0]);

  const transactions = await lockTransactionsForAssignment(client, ids);
  if (!transactions.every(canAssignCategory)) {
    throw new ApiError(409, 'category_transaction_ineligible', 'Choose transactions with editable categories.');
  }
  if (category && category.kind !== 'both' && transactions.some(
    item => transactionCategoryKind(item.kind, item.hasDestination) !== category.kind,
  )) {
    throw new ApiError(409, 'category_kind_mismatch', 'Choose a category that matches all selected transaction types.');
  }
  await client.query(
    `UPDATE transactions t SET category_id = $2, category_locked = t.category_locked OR EXISTS (
       SELECT 1 FROM bank_transactions bt WHERE bt.ledger_transaction_id = t.id AND bt.user_id = t.user_id
     )
     WHERE t.id = ANY($1::uuid[]) AND t.category_id IS DISTINCT FROM $2`,
    [ids, categoryId],
  );
}
