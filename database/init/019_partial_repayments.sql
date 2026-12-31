BEGIN;

CREATE OR REPLACE FUNCTION app.remaining_repayment(received numeric, allocations jsonb)
RETURNS numeric LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT received - COALESCE(sum((a->>'amount')::numeric), 0)
  FROM jsonb_array_elements(allocations) a;
$$;

CREATE OR REPLACE FUNCTION app.validate_reimbursement_link() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE part record; original transactions%ROWTYPE; returned numeric;
BEGIN
  IF NEW.original_transaction_id IS NOT NULL AND NEW.reimbursement_allocations<>'[]' THEN
    RAISE EXCEPTION 'Choose either one expense or a split.' USING ERRCODE='23514';
  END IF;
  IF NEW.kind='reimbursement' AND NEW.voided_at IS NULL THEN
    IF NEW.original_transaction_id IS NOT NULL OR NEW.reimbursement_allocations<>'[]' THEN NEW.category_id := NULL; END IF;
    IF NEW.reimbursement_allocations<>'[]' THEN
      -- The unassigned portion remains available on this same receipt.
      IF app.remaining_repayment(NEW.amount,NEW.reimbursement_allocations)<0 OR EXISTS (SELECT 1 FROM jsonb_array_elements(NEW.reimbursement_allocations) a
        WHERE (a->>'amount') IS NULL OR (a->>'expenseId') IS NULL OR (a->>'amount')::numeric<=0)
        OR (SELECT count(*)<>count(DISTINCT (a->>'expenseId')::uuid) FROM jsonb_array_elements(NEW.reimbursement_allocations) a) THEN
        RAISE EXCEPTION 'Use positive amounts, one per expense, within the received payment.' USING ERRCODE='23514',CONSTRAINT='reimbursement_split_invalid';
      END IF;
    END IF;
    -- Sorted locks serialize simultaneous splits without reversing lock order.
    FOR part IN SELECT NEW.original_transaction_id AS expense_id,NEW.amount AS amount WHERE NEW.original_transaction_id IS NOT NULL
      UNION ALL SELECT (a->>'expenseId')::uuid,(a->>'amount')::numeric FROM jsonb_array_elements(NEW.reimbursement_allocations) a
      ORDER BY expense_id
    LOOP
      SELECT * INTO original FROM transactions WHERE id=part.expense_id AND user_id=NEW.user_id FOR UPDATE;
      IF NOT FOUND OR original.kind<>'expense' OR original.voided_at IS NOT NULL OR original.currency<>NEW.currency THEN
        RAISE EXCEPTION 'Choose an active expense in the same currency.' USING ERRCODE='23514',CONSTRAINT='reimbursement_original_invalid';
      END IF;
      SELECT COALESCE(sum(amount),0) INTO returned FROM reimbursement_shares WHERE expense_id=original.id AND repayment_id<>NEW.id;
      IF returned+part.amount>original.amount THEN
        RAISE EXCEPTION 'Money paid back exceeds the remaining expense.' USING ERRCODE='23514',CONSTRAINT='reimbursement_amount_exceeded';
      END IF;
    END LOOP;
  END IF;
  IF TG_OP='UPDATE' AND OLD.kind='expense' THEN
    SELECT COALESCE(sum(amount),0) INTO returned FROM reimbursement_shares WHERE expense_id=OLD.id;
    IF returned>0 AND (NEW.kind<>'expense' OR NEW.voided_at IS NOT NULL OR NEW.currency<>OLD.currency OR NEW.amount<returned) THEN
      RAISE EXCEPTION 'Update or remove the linked repayments first.' USING ERRCODE='23514',CONSTRAINT='expense_has_reimbursements';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
COMMIT;
