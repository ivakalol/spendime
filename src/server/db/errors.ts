import { ApiError } from '../errors.js';

interface PgErrorLike {
  code?: string;
  constraint?: string;
}

export function translateDatabaseError(error: unknown): never {
  const pgError = error as PgErrorLike;
  const reimbursementErrors: Record<string, string> = {
    reimbursement_split_invalid: 'Use positive amounts, one per expense, within the received payment.',
    reimbursement_original_invalid: 'Choose an active expense in the same currency.',
    reimbursement_amount_exceeded: 'Money paid back exceeds the remaining expense.',
    expense_has_reimbursements: 'Update or remove the linked repayments first.',
    purchase_returns_exceeded: 'Refunds and repayments together exceed the purchase amount.',
    debt_balance_invalid: 'This change would make the outstanding debt negative.',
    refund_link_invalid: 'Update or remove the linked refund first.',
  };
  if (pgError.code === '23514' && pgError.constraint && reimbursementErrors[pgError.constraint]) {
    throw new ApiError(400, pgError.constraint, reimbursementErrors[pgError.constraint]!);
  }
  if (pgError.code === '23505') {
    throw new ApiError(409, 'conflict', 'A resource with these values already exists.');
  }
  if (pgError.code === '23503' || pgError.code === '23514' || pgError.code === '22P02') {
    throw new ApiError(400, 'invalid_reference', 'The request contains invalid or unavailable values.');
  }
  if (pgError.code === '42501') {
    throw new ApiError(404, 'not_found', 'The requested resource was not found.');
  }
  throw error;
}
