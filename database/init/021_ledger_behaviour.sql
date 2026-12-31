BEGIN;
-- Migration 018 left PostgreSQL to name its multi-column check.
DO $$ DECLARE constraint_name text;
BEGIN
  FOR constraint_name IN SELECT conname FROM pg_constraint
    WHERE conrelid='transactions'::regclass AND contype='c'
      AND pg_get_constraintdef(oid) LIKE '%recurring_due_on IS NULL%recurring_rule_id IS NOT NULL%expense%is_lending%'
  LOOP
    EXECUTE format('ALTER TABLE transactions DROP CONSTRAINT %I',constraint_name);
  END LOOP;
END $$;
ALTER TABLE transactions ADD CONSTRAINT transactions_recurring_due_on_check CHECK (
  recurring_due_on IS NULL OR (recurring_rule_id IS NOT NULL AND kind IN ('expense','income','transfer') AND NOT is_lending));
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS remainder_is_income boolean NOT NULL DEFAULT false;
ALTER TABLE transactions DROP CONSTRAINT IF EXISTS mixed_income_valid;
ALTER TABLE transactions ADD CONSTRAINT mixed_income_valid CHECK (
  NOT remainder_is_income OR (kind='reimbursement' AND reimbursement_allocations<>'[]'));

CREATE OR REPLACE VIEW ledger_reporting WITH (security_invoker=true) AS
SELECT s.*,t.income_months,CASE WHEN s.kind='income' THEN s.amount
  WHEN t.remainder_is_income THEN app.remaining_repayment(s.amount,s.reimbursement_allocations)
  ELSE 0 END AS income_amount
FROM transaction_spending s JOIN transactions t ON t.id=s.id AND t.user_id=s.user_id;

-- Existing balances are the baseline. Do not replay old payments on upgrade.
CREATE OR REPLACE FUNCTION app.apply_debt_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE delta numeric := 0; target uuid;
BEGIN
  IF TG_OP='UPDATE' AND OLD.kind IN ('liability_payment','liability_drawdown') THEN
    IF OLD.liability_id IS DISTINCT FROM NEW.liability_id THEN
      RAISE EXCEPTION 'Cannot move debt payment' USING ERRCODE='23514';
    END IF;
    IF OLD.voided_at IS NULL THEN
      delta := CASE WHEN OLD.kind='liability_payment' THEN OLD.amount ELSE -OLD.amount END;
    END IF;
  END IF;
  IF NEW.kind NOT IN ('liability_payment','liability_drawdown') THEN RETURN NEW; END IF;
  IF NEW.voided_at IS NULL THEN
    delta := delta + CASE WHEN NEW.kind='liability_payment' THEN -NEW.amount ELSE NEW.amount END;
  END IF;
  IF delta=0 THEN RETURN NEW; END IF;
  UPDATE liabilities SET outstanding_balance=outstanding_balance+delta,
    status=CASE WHEN status='cancelled' THEN status WHEN outstanding_balance+delta=0 THEN 'paid'
      WHEN status='paid' THEN 'active' ELSE status END
    WHERE id=NEW.liability_id AND user_id=NEW.user_id AND currency=NEW.currency
      AND outstanding_balance+delta>=0 RETURNING id INTO target;
  IF target IS NULL THEN RAISE EXCEPTION 'Invalid debt amount' USING ERRCODE='23514',CONSTRAINT='debt_balance_invalid'; END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS apply_debt_change ON transactions;
CREATE TRIGGER apply_debt_change AFTER INSERT OR UPDATE OF amount,liability_id,voided_at,currency ON transactions
  FOR EACH ROW EXECUTE FUNCTION app.apply_debt_change();

CREATE OR REPLACE FUNCTION app.estimate_asset_value() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.initial_value<>OLD.initial_value AND current_setting('app.explicit_asset_value',true) IS DISTINCT FROM 'yes' THEN
    NEW.current_value := greatest(0,OLD.current_value+NEW.initial_value-OLD.initial_value);
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS estimate_asset_value ON assets;
CREATE TRIGGER estimate_asset_value BEFORE UPDATE OF initial_value ON assets
  FOR EACH ROW EXECUTE FUNCTION app.estimate_asset_value();
DROP TRIGGER IF EXISTS assets_record_value ON assets;
CREATE TRIGGER assets_record_value AFTER INSERT OR UPDATE OF current_value,initial_value ON assets
  FOR EACH ROW EXECUTE FUNCTION app.record_asset_value();
COMMIT;
