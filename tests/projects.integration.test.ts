import type pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/server/app.js';
import { loadConfig } from '../src/server/config.js';
import { assertSafeRuntimeRole, createPool } from '../src/server/db/pool.js';
import { withUserTransaction } from '../src/server/db/transactions.js';

describe('project budgets', () => {
  let pool: pg.Pool;
  let owner: ReturnType<typeof request.agent>;
  let other: ReturnType<typeof request.agent>;
  const userIds: string[] = [];

  beforeAll(async () => {
    const config = loadConfig({ ...process.env, NODE_ENV: 'test', COOKIE_SECURE: 'never', AUTH_RATE_LIMIT_MAX: '100' });
    pool = createPool(config.databaseUrl, 4);
    await assertSafeRuntimeRole(pool);
    const app = createApp(pool, config);
    owner = request.agent(app);
    other = request.agent(app);
    for (const agent of [owner, other]) {
      const { body } = await agent.post('/api/auth/register').send({
        email: `projects-${crypto.randomUUID()}@example.test`, password: 'Correct-Horse-47!', displayName: 'Projects',
      }).expect(201);
      userIds.push(body.data.user.id);
    }
  });

  afterAll(async () => {
    if (!pool) return;
    try {
      for (const id of userIds) {
        await withUserTransaction(pool, id, client => client.query('DELETE FROM bank_refund_links WHERE user_id = $1', [id]));
      }
      await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [userIds]);
    } finally {
      await pool.end();
    }
  });

  it('counts exact net spending once and recomputes when a link or credit changes', async () => {
    const { body: account } = await owner.post('/api/accounts').send({
      name: 'Cash', kind: 'cash', currency: 'EUR', openingBalance: '2000.00',
    }).expect(201);
    const accountId = account.data.id;
    const createTransaction = async (input: Record<string, unknown>) => {
      const { body } = await owner.post('/api/transactions').send({
        currency: 'EUR', occurredAt: '2026-11-19T12:00:00Z', ...input,
      }).expect(201);
      return body.data.id as string;
    };
    const createProject = async (name: string, currency = 'EUR') => {
      const { body } = await owner.post('/api/projects').send({ name, currency, budget: '500' }).expect(201);
      return body.data.id as string;
    };
    const project = await createProject('Trip');
    const second = await createProject('Other trip');
    const wrongCurrency = await createProject('USD purchases', 'USD');
    const expense = await createTransaction({ kind: 'expense', amount: '600.0001', sourceAccountId: accountId, description: 'Hotel' });
    const dinner = await createTransaction({ kind: 'expense', amount: '80', sourceAccountId: accountId, description: 'Dinner' });
    const bankRefund = await createTransaction({ kind: 'refund', amount: '40', destinationAccountId: accountId });
    const manualRefund = await createTransaction({ kind: 'refund', amount: '20', destinationAccountId: accountId });
    const repayment = await createTransaction({
      kind: 'reimbursement', amount: '50', destinationAccountId: accountId, originalTransactionId: expense,
    });
    await createTransaction({
      kind: 'reimbursement', amount: '100', destinationAccountId: accountId,
      reimbursementAllocations: [{ expenseId: expense, amount: '70' }, { expenseId: dinner, amount: '30' }],
    });
    await withUserTransaction(pool, userIds[0]!, client => client.query(
      'INSERT INTO bank_refund_links (refund_transaction_id, user_id, original_transaction_id) VALUES ($1, $2, $3)',
      [bankRefund, userIds[0], expense],
    ));

    const assign = (id: string, projectId: string | null) =>
      owner.put(`/api/projects/transactions/${id}`).send({ projectId });
    const balance = (await owner.get(`/api/accounts/${accountId}`).expect(200)).body.data.currentBalance;

    await assign(expense, wrongCurrency).expect(409);
    await assign(bankRefund, project).expect(409);
    await assign(repayment, project).expect(409);
    await assign(expense, project).expect(204);
    await assign(expense, project).expect(204);
    await assign(dinner, second).expect(204);
    await assign(manualRefund, project).expect(204);
    await owner.get(`/api/projects/${project}`).expect(200).expect(({ body }) => {
      expect(body.data).toMatchObject({
        spent: '420.0001', remaining: '79.9999', refundTotal: '60.0000', reimbursementTotal: '120.0000', entryCount: 2,
      });
    });
    await owner.get(`/api/projects/${second}`).expect(200).expect(({ body }) => {
      expect(body.data).toMatchObject({ spent: '50.0000', reimbursementTotal: '30' });
    });
    await owner.get(`/api/projects/${project}/entries?limit=1`).expect(200)
      .expect(({ body }) => expect(body.data).toHaveLength(1));
    await owner.get('/api/transactions?kind=refund&currency=EUR&projectLinkable=true').expect(200)
      .expect(({ body }) => expect(body.data.map((item: { id: string }) => item.id)).toEqual([manualRefund]));
    await owner.get(`/api/accounts/${accountId}`).expect(200)
      .expect(({ body }) => expect(body.data.currentBalance).toBe(balance));

    await other.get(`/api/projects/${project}`).expect(404);
    await other.get(`/api/projects/${project}/entries`).expect(404);
    await other.put(`/api/projects/transactions/${expense}`).send({ projectId: null }).expect(404);
    const otherProject = (await other.post('/api/projects').send({ name: 'Private', budget: '200', currency: 'EUR' }).expect(201)).body.data.id;
    await assign(expense, otherProject).expect(404);

    await owner.patch(`/api/projects/${second}`).send({ isArchived: true }).expect(200);
    await assign(expense, second).expect(409);
    await owner.patch(`/api/projects/${second}`).send({ isArchived: false }).expect(200);
    await assign(expense, second).expect(204);
    await owner.get(`/api/projects/${project}`).expect(200)
      .expect(({ body }) => expect(body.data).toMatchObject({ spent: '-20.0000', entryCount: 1 }));
    await owner.delete(`/api/transactions/${bankRefund}`).expect(204);
    await owner.delete(`/api/transactions/${repayment}`).expect(204);
    await owner.get(`/api/projects/${second}`).expect(200)
      .expect(({ body }) => expect(body.data).toMatchObject({ spent: '580.0001', remaining: '-80.0001' }));
    await assign(expense, null).expect(204);
    await owner.get(`/api/transactions/${expense}`).expect(200)
      .expect(({ body }) => expect(body.data).toMatchObject({ projectId: null, amount: '600.0001' }));
    await owner.delete(`/api/transactions/${manualRefund}`).expect(204);
    const loan = await createTransaction({ kind: 'expense', amount: '10', sourceAccountId: accountId });
    await assign(loan, project).expect(204);
    await owner.patch(`/api/transactions/${loan}`).send({ isLending: true, loanBorrower: 'Sam' }).expect(200)
      .expect(({ body }) => expect(body.data.projectId).toBeNull());
    await owner.get(`/api/projects/${project}`).expect(200)
      .expect(({ body }) => expect(body.data).toMatchObject({ spent: '0', entryCount: 0 }));
  });
});
