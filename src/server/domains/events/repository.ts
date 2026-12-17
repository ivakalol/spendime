import type pg from 'pg';
import { requireRow } from '../../routes/helpers.js';
import { lockTransactionsForAssignment, requireSpendingLinksAllowed } from '../transactions/spendingLink.js';

interface EventRecord { id: string; name: string }
interface SpendingRow {
  currency: string;
  categoryId: string | null;
  categoryName: string | null;
  isSystem: boolean | null;
  isTotal: boolean;
  spent: string;
  refundTotal: string;
  reimbursementTotal: string;
  entryCount: number;
}

export async function listEvents(client: pg.PoolClient) {
  return (await client.query<EventRecord>('SELECT id, name FROM events ORDER BY lower(name), id')).rows;
}

export async function getEvent(client: pg.PoolClient, id: string) {
  return requireRow((await client.query<EventRecord>('SELECT id, name FROM events WHERE id = $1', [id])).rows[0]);
}

export async function createEvent(client: pg.PoolClient, userId: string, name: string) {
  return (await client.query<EventRecord>(
    'INSERT INTO events (user_id, name) VALUES ($1, $2) RETURNING id, name', [userId, name],
  )).rows[0]!;
}

export async function renameEvent(client: pg.PoolClient, id: string, name: string) {
  return requireRow((await client.query<EventRecord>(
    'UPDATE events SET name = $2 WHERE id = $1 RETURNING id, name', [id, name],
  )).rows[0]);
}

export async function getEventSpending(client: pg.PoolClient, id: string) {
  const event = await getEvent(client, id);
  const { rows } = await client.query<SpendingRow>(
    `SELECT e.currency, e.category_id AS "categoryId", c.name AS "categoryName", c.is_system AS "isSystem",
       grouping(e.category_id) = 1 AS "isTotal", sum(e.net_amount) AS spent,
       sum(e.refunded_amount) AS "refundTotal", sum(e.reimbursed_amount) AS "reimbursementTotal",
       count(*)::integer AS "entryCount"
     FROM event_spending_entries e
     LEFT JOIN categories c ON c.id = e.category_id AND c.user_id = e.user_id
     WHERE e.event_id = $1
     GROUP BY GROUPING SETS ((e.currency), (e.currency, e.category_id, c.name, c.is_system))
     ORDER BY e.currency, spent DESC, c.name, e.category_id`,
    [id],
  );
  const totals = rows.filter(row => row.isTotal).map(({ currency, spent, refundTotal, reimbursementTotal, entryCount }) =>
    ({ currency, spent, refundTotal, reimbursementTotal, entryCount }));
  const categories = rows.filter(row => !row.isTotal).map(({ currency, categoryId, categoryName, isSystem, spent }) =>
    ({ currency, categoryId, categoryName, isSystem: isSystem ?? false, spent }));
  return { ...event, totals, categories };
}

export async function listEventEntries(client: pg.PoolClient, id: string, limit: number, offset: number) {
  await getEvent(client, id);
  return (await client.query(
    `SELECT e.id, e.kind, e.currency, e.occurred_at AS "occurredAt", e.description, e.merchant,
       e.category_id AS "categoryId", c.name AS "categoryName", COALESCE(c.is_system, false) AS "isSystem",
       e.amount, e.net_amount AS "netAmount", e.refunded_amount AS "refundAmount", e.reimbursed_amount AS "reimbursedAmount"
     FROM event_spending_entries e
     LEFT JOIN categories c ON c.id = e.category_id AND c.user_id = e.user_id
     WHERE e.event_id = $1 ORDER BY e.occurred_at DESC, e.id DESC LIMIT $2 OFFSET $3`,
    [id, limit, offset],
  )).rows;
}

export async function setTransactionEvent(
  client: pg.PoolClient, userId: string, transactionId: string, eventId: string | null,
) {
  await setTransactionsEvent(client, userId, [transactionId], eventId);
}

export async function setTransactionsEvent(
  client: pg.PoolClient, userId: string, transactionIds: string[], eventId: string | null,
) {
  const transactions = await lockTransactionsForAssignment(client, transactionIds);
  if (eventId === null) {
    await client.query('DELETE FROM event_transactions WHERE transaction_id = ANY($1::uuid[])', [transactionIds]);
    return;
  }
  requireSpendingLinksAllowed(transactions, 'event_transaction_ineligible');
  await getEvent(client, eventId);
  await client.query(
    `INSERT INTO event_transactions (transaction_id, event_id, user_id)
     SELECT id, $2, $3 FROM unnest($1::uuid[]) AS items(id)
     ON CONFLICT (transaction_id) DO UPDATE SET event_id = EXCLUDED.event_id`,
    [transactionIds, eventId, userId],
  );
}
