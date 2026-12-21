ALTER TABLE transactions ADD COLUMN IF NOT EXISTS income_months smallint
  CHECK (kind = 'income' AND income_months BETWEEN 2 AND 120 OR income_months IS NULL);
