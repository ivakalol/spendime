BEGIN;

CREATE TABLE IF NOT EXISTS projects (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name varchar(100) NOT NULL CHECK (btrim(name) <> ''),
    budget numeric(19, 4) NOT NULL CHECK (budget > 0),
    currency varchar(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
    is_archived boolean NOT NULL DEFAULT false,
    UNIQUE (id, user_id, currency)
);

CREATE TABLE IF NOT EXISTS project_transactions (
    transaction_id uuid PRIMARY KEY,
    project_id uuid NOT NULL,
    user_id uuid NOT NULL,
    currency varchar(3) NOT NULL,
    FOREIGN KEY (transaction_id, user_id) REFERENCES transactions(id, user_id) ON DELETE CASCADE,
    FOREIGN KEY (project_id, user_id, currency) REFERENCES projects(id, user_id, currency) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS projects_user_idx ON projects(user_id);
CREATE INDEX IF NOT EXISTS project_transactions_project_idx ON project_transactions(user_id, project_id);
CREATE INDEX IF NOT EXISTS bank_refund_links_original_idx ON bank_refund_links(user_id, original_transaction_id);

ALTER TABLE projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE project_transactions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS projects_owner ON projects;
DROP POLICY IF EXISTS project_transactions_owner ON project_transactions;
CREATE POLICY projects_owner ON projects
    USING (user_id = app.current_user_id()) WITH CHECK (user_id = app.current_user_id());
CREATE POLICY project_transactions_owner ON project_transactions
    USING (user_id = app.current_user_id()) WITH CHECK (user_id = app.current_user_id());

CREATE OR REPLACE FUNCTION app.detach_ineligible_project_transaction()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.voided_at IS NOT NULL OR NEW.kind <> OLD.kind
        OR NEW.is_lending OR NEW.currency <> OLD.currency THEN
        DELETE FROM project_transactions WHERE transaction_id = NEW.id AND user_id = NEW.user_id;
    END IF;
    RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS transactions_detach_project ON transactions;
CREATE TRIGGER transactions_detach_project
    AFTER UPDATE OF kind, is_lending, currency, voided_at ON transactions
    FOR EACH ROW EXECUTE FUNCTION app.detach_ineligible_project_transaction();

CREATE OR REPLACE VIEW project_spending_entries WITH (security_invoker = true) AS
SELECT link.project_id, link.user_id, t.id, t.kind, t.currency, t.occurred_at,
    t.description, t.merchant, t.amount,
    CASE WHEN t.kind = 'expense' THEN COALESCE(refunds.total, 0) ELSE t.amount END AS refunded_amount,
    CASE WHEN t.kind = 'expense' THEN t.reimbursed_amount ELSE 0 END AS reimbursed_amount,
    CASE WHEN t.kind = 'expense' THEN t.spending_amount - COALESCE(refunds.total, 0)
         ELSE -t.amount END AS net_amount
FROM project_transactions link
JOIN transaction_spending t ON t.id = link.transaction_id
    AND t.user_id = link.user_id AND t.currency = link.currency
LEFT JOIN LATERAL (
    SELECT sum(refund.amount) AS total
    FROM bank_refund_links match
    JOIN transactions refund ON refund.id = match.refund_transaction_id AND refund.user_id = match.user_id
    WHERE match.original_transaction_id = t.id AND match.user_id = t.user_id
        AND refund.kind = 'refund' AND refund.voided_at IS NULL AND refund.currency = t.currency
) refunds ON t.kind = 'expense'
WHERE t.voided_at IS NULL AND NOT t.is_lending
    AND (t.kind = 'expense' OR (t.kind = 'refund' AND NOT EXISTS (
        SELECT 1 FROM bank_refund_links match WHERE match.refund_transaction_id = t.id AND match.user_id = t.user_id
    )));

COMMIT;
