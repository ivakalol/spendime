// Leave space for the assignment fields within the API's 16 KiB JSON body limit.
export const MAX_BULK_TRANSACTIONS = 400;

export type BulkTransactionAssignment = { transactionIds: string[] } & (
  { action: 'event'; eventId: string } | { action: 'category'; categoryId: string | null }
);

interface AssignableTransaction {
  kind: string;
  isLending?: boolean;
  voidedAt: Date | string | null;
  refundMatchedToExpense?: boolean;
}

export function canAssignSpendingGroup(item: AssignableTransaction): boolean {
  return !item.voidedAt && !item.isLending &&
    (item.kind === 'expense' || (item.kind === 'refund' && !item.refundMatchedToExpense));
}

export function canAssignCategory(item: AssignableTransaction): boolean {
  return !item.voidedAt && !item.isLending && item.kind !== 'transfer' && item.kind !== 'reimbursement';
}

export function transactionCategoryKind(kind: string, hasDestination: boolean): 'expense' | 'income' {
  return ['income', 'asset_sale', 'liability_drawdown'].includes(kind) || (kind === 'adjustment' && hasDestination)
    ? 'income' : 'expense';
}
