ALTER TABLE transactions ADD COLUMN IF NOT EXISTS recurring_due_on date
  CHECK (recurring_due_on IS NULL OR (recurring_rule_id IS NOT NULL AND kind = 'expense' AND NOT is_lending));

CREATE UNIQUE INDEX IF NOT EXISTS transactions_recurring_occurrence_unique
  ON transactions (recurring_rule_id, recurring_due_on)
  WHERE recurring_due_on IS NOT NULL AND voided_at IS NULL;
