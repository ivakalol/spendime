BEGIN;

ALTER TABLE bank_account_links ADD COLUMN IF NOT EXISTS sync_retry_at timestamptz;
ALTER TABLE bank_transactions ADD COLUMN IF NOT EXISTS review_reason text
  CHECK (review_reason IN ('possible_duplicate','refund_overlap'));
CREATE INDEX IF NOT EXISTS bank_provider_id_idx
  ON bank_transactions(bank_account_link_id,provider_transaction_id) WHERE provider_transaction_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS bank_entry_reference_idx
  ON bank_transactions(bank_account_link_id,entry_reference) WHERE entry_reference IS NOT NULL;
CREATE INDEX IF NOT EXISTS bank_movement_lookup_idx
  ON bank_transactions(bank_account_link_id,amount,currency,direction,occurred_on);

CREATE OR REPLACE FUNCTION app.bank_refunded(owner_id uuid, purchase_id uuid)
RETURNS numeric LANGUAGE sql STABLE AS $$
  SELECT COALESCE(sum(r.amount),0) FROM bank_refund_links link
  JOIN transactions r ON r.id=link.refund_transaction_id AND r.user_id=link.user_id
  WHERE link.user_id=owner_id AND link.original_transaction_id=purchase_id AND r.voided_at IS NULL;
$$;

-- Serialize both kinds of return on the purchase. Compute totals after taking
-- the lock, so a concurrent refund and repayment cannot both spend the same room.
CREATE OR REPLACE FUNCTION app.check_purchase_returns(owner_id uuid, purchase_id uuid)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE purchase transactions%ROWTYPE; refunded numeric; repaid numeric;
BEGIN
  SELECT * INTO purchase FROM transactions WHERE user_id=owner_id AND id=purchase_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Missing purchase' USING ERRCODE='23514',CONSTRAINT='refund_link_invalid';
  END IF;
  refunded := app.bank_refunded(owner_id,purchase_id);
  IF refunded=0 THEN RETURN; END IF;
  IF purchase.kind<>'expense' OR purchase.is_lending OR purchase.voided_at IS NOT NULL OR EXISTS (
    SELECT FROM bank_refund_links link JOIN transactions r ON r.id=link.refund_transaction_id
    WHERE link.user_id=owner_id AND link.original_transaction_id=purchase_id AND r.voided_at IS NULL
      AND (r.kind<>'refund' OR r.currency<>purchase.currency)
  ) THEN
    RAISE EXCEPTION 'Invalid refund link' USING ERRCODE='23514',CONSTRAINT='refund_link_invalid';
  END IF;
  SELECT COALESCE(sum(amount),0) INTO repaid FROM reimbursement_shares
    WHERE user_id=owner_id AND expense_id=purchase_id;
  IF refunded+repaid>purchase.amount THEN
    RAISE EXCEPTION 'Combined returns exceed purchase' USING ERRCODE='23514',CONSTRAINT='purchase_returns_exceeded';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION app.validate_purchase_returns() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE purchase_id uuid;
BEGIN
  IF TG_TABLE_NAME='bank_refund_links' THEN
    PERFORM app.check_purchase_returns(NEW.user_id,NEW.original_transaction_id);
  ELSIF NEW.kind='reimbursement' AND NEW.voided_at IS NULL THEN
    FOR purchase_id IN SELECT expense_id FROM reimbursement_shares
      WHERE repayment_id=NEW.id AND user_id=NEW.user_id ORDER BY expense_id
    LOOP
      PERFORM app.check_purchase_returns(NEW.user_id,purchase_id);
    END LOOP;
  ELSIF TG_OP='UPDATE' AND OLD.kind='expense' AND EXISTS (
    SELECT FROM bank_refund_links WHERE user_id=NEW.user_id AND original_transaction_id=NEW.id
  ) THEN
    PERFORM app.check_purchase_returns(NEW.user_id,NEW.id);
  ELSIF TG_OP='UPDATE' AND OLD.kind='refund' AND NEW.voided_at IS NULL THEN
    SELECT original_transaction_id INTO purchase_id FROM bank_refund_links
      WHERE refund_transaction_id=NEW.id AND user_id=NEW.user_id;
    IF FOUND THEN PERFORM app.check_purchase_returns(NEW.user_id,purchase_id); END IF;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS check_purchase_returns ON transactions;
CREATE TRIGGER check_purchase_returns AFTER INSERT OR UPDATE OF
  amount, currency, kind, is_lending, voided_at, original_transaction_id, reimbursement_allocations
  ON transactions FOR EACH ROW EXECUTE FUNCTION app.validate_purchase_returns();
DROP TRIGGER IF EXISTS check_refund_link ON bank_refund_links;
CREATE TRIGGER check_refund_link AFTER INSERT OR UPDATE ON bank_refund_links
  FOR EACH ROW EXECUTE FUNCTION app.validate_purchase_returns();

COMMIT;
