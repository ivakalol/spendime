BEGIN;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS transfer_group_id uuid;
CREATE INDEX IF NOT EXISTS transactions_transfer_group_idx ON transactions(user_id,transfer_group_id)
  WHERE transfer_group_id IS NOT NULL;
-- Preserve the grouping even after bank connection data is removed.
UPDATE transactions t SET transfer_group_id=p.id
FROM bank_transfer_pairs p JOIN bank_transactions b
  ON b.id IN (p.debit_bank_transaction_id,p.credit_bank_transaction_id)
WHERE t.user_id=p.user_id AND t.id=b.ledger_transaction_id AND t.transfer_group_id IS NULL;
COMMIT;
