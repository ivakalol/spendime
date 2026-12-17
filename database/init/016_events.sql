BEGIN;

CREATE TABLE IF NOT EXISTS events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name varchar(100) NOT NULL CHECK (btrim(name) <> ''),
    UNIQUE (id, user_id)
);

CREATE TABLE IF NOT EXISTS event_transactions (
    transaction_id uuid PRIMARY KEY,
    event_id uuid NOT NULL, 
    user_id uuid NOT NULL,
    FOREIGN KEY (transaction_id, user_id) REFERENCES transactions(id, user_id) ON DELETE CASCADE,
    FOREIGN KEY (event_id, user_id) REFERENCES events(id, user_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS events_user_idx ON events(user_id);
CREATE INDEX IF NOT EXISTS event_transactions_event_idx ON event_transactions(user_id, event_id);

ALTER TABLE events ENABLE ROW LEVEL SECURITY;
ALTER TABLE event_transactions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS events_owner ON events;
DROP POLICY IF EXISTS event_transactions_owner ON event_transactions;
CREATE POLICY events_owner ON events
    USING (user_id = app.current_user_id()) WITH CHECK (user_id = app.current_user_id());
CREATE POLICY event_transactions_owner ON event_transactions
    USING (user_id = app.current_user_id()) WITH CHECK (user_id = app.current_user_id());

CREATE OR REPLACE FUNCTION app.detach_ineligible_event_transaction()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.voided_at IS NOT NULL OR NEW.kind <> OLD.kind OR NEW.is_lending THEN
        DELETE FROM event_transactions WHERE transaction_id = NEW.id AND user_id = NEW.user_id;
    END IF;
    RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS transactions_detach_event ON transactions;
CREATE TRIGGER transactions_detach_event
    AFTER UPDATE OF kind, is_lending, voided_at ON transactions
    FOR EACH ROW EXECUTE FUNCTION app.detach_ineligible_event_transaction();

CREATE OR REPLACE VIEW linked_spending_entries WITH (security_invoker = true) AS
SELECT t.user_id, t.id, t.kind, t.currency, t.occurred_at, t.description, t.merchant, t.amount,
    t.effective_category_id AS category_id,
    CASE WHEN t.kind = 'expense' THEN COALESCE(refunds.total, 0) ELSE t.amount END AS refunded_amount,
    CASE WHEN t.kind = 'expense' THEN t.reimbursed_amount ELSE 0 END AS reimbursed_amount,
    CASE WHEN t.kind = 'expense' THEN t.spending_amount - COALESCE(refunds.total, 0)
         ELSE -t.amount END AS net_amount
FROM transaction_spending t
LEFT JOIN LATERAL (
    SELECT sum(refund.amount) AS total
    FROM bank_refund_links link
    JOIN transactions refund ON refund.id = link.refund_transaction_id AND refund.user_id = link.user_id
    WHERE link.original_transaction_id = t.id AND link.user_id = t.user_id
        AND refund.kind = 'refund' AND refund.voided_at IS NULL AND refund.currency = t.currency
) refunds ON t.kind = 'expense'
WHERE t.voided_at IS NULL AND NOT t.is_lending
    AND (t.kind = 'expense' OR (t.kind = 'refund' AND NOT EXISTS (
        SELECT 1 FROM bank_refund_links link WHERE link.refund_transaction_id = t.id AND link.user_id = t.user_id
    )));

CREATE OR REPLACE VIEW project_spending_entries WITH (security_invoker = true) AS
SELECT link.project_id, link.user_id, t.id, t.kind, t.currency, t.occurred_at,
    t.description, t.merchant, t.amount, t.refunded_amount, t.reimbursed_amount, t.net_amount
FROM project_transactions link
JOIN linked_spending_entries t ON t.id = link.transaction_id
    AND t.user_id = link.user_id AND t.currency = link.currency;

CREATE OR REPLACE VIEW event_spending_entries WITH (security_invoker = true) AS
SELECT link.event_id, t.*
FROM event_transactions link
JOIN linked_spending_entries t ON t.id = link.transaction_id AND t.user_id = link.user_id;

COMMIT;
