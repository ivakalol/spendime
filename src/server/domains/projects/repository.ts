import type pg from 'pg';
import { ApiError } from '../../errors.js';
import { requireRow } from '../../routes/helpers.js';

const projectSummary = `
  SELECT p.id, p.name, p.currency, p.budget, p.is_archived AS "isArchived",
    totals.spent, totals."refundTotal", totals."reimbursementTotal", totals."entryCount",
    p.budget - totals.spent AS "remaining"
  FROM projects p
  CROSS JOIN LATERAL (
    SELECT COALESCE(sum(e.net_amount), 0) AS spent,
      COALESCE(sum(e.refunded_amount), 0) AS "refundTotal",
      COALESCE(sum(e.reimbursed_amount), 0) AS "reimbursementTotal",
      count(*)::integer AS "entryCount"
    FROM project_spending_entries e
    WHERE e.project_id = p.id AND e.user_id = p.user_id
  ) totals`;

export async function listProjects(client: pg.PoolClient) {
  return (await client.query(`${projectSummary} ORDER BY p.is_archived, lower(p.name), p.id`)).rows;
}

export async function getProject(client: pg.PoolClient, id: string) {
  return (await client.query(`${projectSummary} WHERE p.id = $1`, [id])).rows[0];
}

export async function createProject(
  client: pg.PoolClient, userId: string, input: { name: string; budget: string; currency: string },
) {
  const { rows } = await client.query<{ id: string }>(
    'INSERT INTO projects (user_id, name, budget, currency) VALUES ($1, $2, $3, $4) RETURNING id',
    [userId, input.name, input.budget, input.currency],
  );
  return getProject(client, rows[0]!.id);
}

export async function updateProject(
  client: pg.PoolClient, id: string, input: { name?: string | undefined; budget?: string | undefined; isArchived?: boolean | undefined },
) {
  const updated = await client.query(
    `UPDATE projects SET name = COALESCE($2, name), budget = COALESCE($3, budget),
       is_archived = COALESCE($4, is_archived) WHERE id = $1 RETURNING id`,
    [id, input.name, input.budget, input.isArchived],
  );
  requireRow(updated.rows[0]);
  return getProject(client, id);
}

export async function listProjectEntries(client: pg.PoolClient, id: string, limit: number, offset: number) {
  return (await client.query(
    `SELECT e.id, e.kind, e.currency, e.occurred_at AS "occurredAt", e.description, e.merchant,
       e.amount, e.refunded_amount AS "refundAmount", e.reimbursed_amount AS "reimbursedAmount",
       e.net_amount AS "netAmount"
     FROM project_spending_entries e
     WHERE e.project_id = $1 ORDER BY e.occurred_at DESC, e.id DESC LIMIT $2 OFFSET $3`,
    [id, limit, offset],
  )).rows;
}

export async function setTransactionProject(
  client: pg.PoolClient, userId: string, transactionId: string, projectId: string | null,
) {
  const transaction = requireRow((await client.query<{
    kind: string; currency: string; is_lending: boolean; voided_at: Date | null;
  }>(`SELECT kind, currency, is_lending, voided_at FROM transactions WHERE id = $1 FOR UPDATE`,
    [transactionId])).rows[0]);

  if (projectId === null) {
    await client.query('DELETE FROM project_transactions WHERE transaction_id = $1', [transactionId]);
    return;
  }
  const matchedRefund = transaction.kind === 'refund' && (await client.query(
    'SELECT 1 FROM bank_refund_links WHERE refund_transaction_id = $1', [transactionId],
  )).rows.length > 0;
  if (transaction.voided_at || transaction.is_lending || matchedRefund ||
      !['expense', 'refund'].includes(transaction.kind)) {
    throw new ApiError(409, 'project_transaction_ineligible', 'Choose an active expense or a separately recorded refund.');
  }
  const project = requireRow((await client.query<{ currency: string; is_archived: boolean }>(
    'SELECT currency, is_archived FROM projects WHERE id = $1 FOR SHARE', [projectId],
  )).rows[0]);
  const current = (await client.query<{ project_id: string }>(
    'SELECT project_id FROM project_transactions WHERE transaction_id = $1', [transactionId],
  )).rows[0];
  if (current?.project_id === projectId) return;
  if (project.is_archived) throw new ApiError(409, 'project_archived', 'Restore this project before linking transactions.');
  if (project.currency !== transaction.currency) {
    throw new ApiError(409, 'project_currency_mismatch', 'The transaction and project must use the same currency.');
  }

  await client.query(
    `INSERT INTO project_transactions (transaction_id, project_id, user_id, currency)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (transaction_id) DO UPDATE SET project_id = EXCLUDED.project_id`,
    [transactionId, projectId, userId, transaction.currency],
  );
}
