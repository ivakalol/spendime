import type pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createApp } from '../src/server/app.js';
import { loadConfig } from '../src/server/config.js';
import { assertSafeRuntimeRole, createPool } from '../src/server/db/pool.js';
import { withUserTransaction } from '../src/server/db/transactions.js';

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
      email: `events-${crypto.randomUUID()}@example.test`, password: 'Correct-Horse-47!', displayName: 'Events',
    }).expect(201);
    userIds.push(body.data.user.id);
  }
});

afterAll(async () => {
  if (!pool) return;
  try {
    for (const id of userIds) {
      await withUserTransaction(pool, id, async client => {
        await client.query('DELETE FROM bank_refund_links WHERE user_id = $1', [id]);
        await client.query('DELETE FROM bank_connections WHERE user_id = $1', [id]);
      });
    }
    if (userIds.length) await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [userIds]);
  } finally { await pool.end(); }
});

it('assigns events and categories in atomic batches, including bank category locks', async () => {
  const { body: moneyAccount } = await owner.post('/api/accounts')
    .send({ name: 'Trip cash', kind: 'cash', currency: 'EUR', openingBalance: '1000' }).expect(201);
  const accountId = moneyAccount.data.id;
  const createCategory = async (name: string, kind: string) =>
    (await owner.post('/api/categories').send({ name, kind }).expect(201)).body.data.id as string;
  const food = await createCategory('Bulk food', 'expense');
  const travel = await createCategory('Bulk travel', 'expense');
  const shared = await createCategory('Bulk shared', 'both');
  const { body: event } = await owner.post('/api/events').send({ name: 'Batch trip' }).expect(201);
  const eventId = event.data.id;
  const foreignEvent = (await other.post('/api/events').send({ name: 'Other batch trip' }).expect(201)).body.data.id;
  const createTransaction = async (input: Record<string, unknown>) =>
    (await owner.post('/api/transactions').send({ currency: 'EUR', occurredAt: '2026-11-19T12:00:00Z', ...input })
      .expect(201)).body.data.id as string;
  const dinner = await createTransaction({ kind: 'expense', amount: '45', sourceAccountId: accountId, categoryId: food });
  const taxi = await createTransaction({ kind: 'expense', amount: '20', sourceAccountId: accountId });
  const income = await createTransaction({ kind: 'income', amount: '100', destinationAccountId: accountId });

  await withUserTransaction(pool, userIds[0]!, client => client.query(
    `WITH connection AS (
       INSERT INTO bank_connections (user_id, provider, environment, institution_name, institution_country)
       VALUES ($1, 'enable_banking', 'sandbox', 'Test bank', 'BG') RETURNING id
     ), link AS (
       INSERT INTO bank_account_links (user_id, connection_id, provider_account_id, identification_hash, name, currency)
       SELECT $1, id, 'bulk-test', 'bulk-test', 'Test bank account', 'EUR' FROM connection RETURNING id
     )
     INSERT INTO bank_transactions (user_id, bank_account_link_id, identity_key, status, direction, amount,
       currency, occurred_on, ledger_transaction_id, match_status)
     SELECT $1, id, 'bulk-test-dinner', 'BOOK', 'debit', 45, 'EUR', '2026-11-19', $2, 'posted' FROM link`,
    [userIds[0], dinner],
  ));

  const assignEvent = (ids: string[], target = eventId) =>
    owner.post('/api/transactions/bulk-assign').send({ action: 'event', transactionIds: ids, eventId: target });
  const assignCategory = (ids: string[], categoryId: string | null) =>
    owner.post('/api/transactions/bulk-assign').send({ action: 'category', transactionIds: ids, categoryId });
  const summary = async () => (await owner.get(`/api/events/${eventId}`).expect(200)).body.data;

  await assignEvent([dinner, income]).expect(409);
  await assignEvent([dinner, crypto.randomUUID()]).expect(404);
  await assignEvent([dinner, taxi], foreignEvent).expect(404);
  expect((await summary()).totals).toEqual([]);
  await assignEvent([dinner, taxi, dinner]).expect(204);
  expect((await summary()).totals).toMatchObject([{ currency: 'EUR', spent: '65.0000', entryCount: 2 }]);
  expect((await summary()).categories).toEqual(expect.arrayContaining([
    expect.objectContaining({ categoryId: food, spent: '45.0000' }),
    expect.objectContaining({ categoryId: null, spent: '20.0000' }),
  ]));

  await assignCategory([dinner, income], travel).expect(409);
  await owner.get(`/api/transactions/${dinner}`).expect(200).expect(({ body }) =>
    expect(body.data).toMatchObject({ categoryId: food, categoryLocked: false }));
  await assignCategory([dinner, taxi], travel).expect(204);
  await owner.get(`/api/transactions/${dinner}`).expect(200).expect(({ body }) =>
    expect(body.data).toMatchObject({ categoryId: travel, categoryLocked: true, eventId, amount: '45.0000' }));
  expect((await summary()).categories).toMatchObject([{ categoryId: travel, spent: '65.0000' }]);
  await assignCategory([taxi, income], shared).expect(204);
  await assignCategory([taxi, income], null).expect(204);
  await owner.get(`/api/transactions/${taxi}`).expect(200).expect(({ body }) =>
    expect(body.data).toMatchObject({ categoryId: null, eventId, amount: '20.0000' }));
});

it('groups existing and new expenses with exact category and currency totals, without changing ledger categories', async () => {
  const createEvent = async (agent: typeof owner, name: string) =>
    (await agent.post('/api/events').send({ name }).expect(201)).body.data.id as string;
  const event = await createEvent(owner, 'Serbia trip');
  const secondEvent = await createEvent(owner, 'Other trip');
  const foreignEvent = await createEvent(other, 'Private event');
  const createCategory = async (name: string) =>
    (await owner.post('/api/categories').send({ name, kind: 'expense' }).expect(201)).body.data.id as string;
  const lodging = await createCategory('Lodging');
  const food = await createCategory('Trip food');
  const createAccount = async (currency: string) =>
    (await owner.post('/api/accounts').send({ name: currency, kind: 'cash', currency, openingBalance: '20000' }).expect(201)).body.data.id as string;
  const eur = await createAccount('EUR');
  const rsd = await createAccount('RSD');
  const createTransaction = async (input: Record<string, unknown>) =>
    (await owner.post('/api/transactions').send({ kind: 'expense', currency: 'EUR', occurredAt: '2026-11-19T12:00:00Z', ...input })
      .expect(201)).body.data;
  const assign = (id: string, eventId: string | null) =>
    owner.put(`/api/events/transactions/${id}`).send({ eventId });

  await owner.get(`/api/events/${event}`).expect(200).expect(({ body }) =>
    expect(body.data).toEqual({ id: event, name: 'Serbia trip', totals: [], categories: [] }));
  const hotel = await createTransaction({ amount: '180', sourceAccountId: eur, categoryId: lodging });
  const dinner = await createTransaction({ amount: '45', sourceAccountId: eur, categoryId: food, eventId: event });
  expect(dinner).toMatchObject({ eventId: event, categoryId: food });
  const unrelated = await createTransaction({ amount: '20', sourceAccountId: eur });
  const taxi = await createTransaction({ amount: '3800.42', currency: 'RSD', sourceAccountId: rsd });
  const bankRefund = await createTransaction({ kind: 'refund', amount: '30', destinationAccountId: eur, categoryId: lodging });
  const manualRefund = await createTransaction({ kind: 'refund', amount: '5', destinationAccountId: eur, categoryId: food });
  const reimbursement = await createTransaction({
    kind: 'reimbursement', amount: '30', destinationAccountId: eur,
    reimbursementAllocations: [{ expenseId: dinner.id, amount: '20' }, { expenseId: unrelated.id, amount: '10' }],
  });
  await withUserTransaction(pool, userIds[0]!, client => client.query(
    'INSERT INTO bank_refund_links (refund_transaction_id, user_id, original_transaction_id) VALUES ($1, $2, $3)',
    [bankRefund.id, userIds[0], hotel.id],
  ));
  const project = (await owner.post('/api/projects').send({ name: 'Travel plan', currency: 'EUR', budget: '500' }).expect(201)).body.data.id;
  await owner.put(`/api/projects/transactions/${hotel.id}`).send({ projectId: project }).expect(204);
  const balance = (await owner.get(`/api/accounts/${eur}`).expect(200)).body.data.currentBalance;

  await assign(hotel.id, event).expect(204);
  await assign(hotel.id, event).expect(204);
  await assign(taxi.id, event).expect(204);
  await assign(manualRefund.id, event).expect(204);
  await assign(bankRefund.id, event).expect(409);
  await assign(reimbursement.id, event).expect(409);
  await owner.get(`/api/events/${event}`).expect(200).expect(({ body }) => {
    expect(body.data.totals).toEqual([
      { currency: 'EUR', spent: '170.0000', refundTotal: '35.0000', reimbursementTotal: '20', entryCount: 3 },
      { currency: 'RSD', spent: '3800.4200', refundTotal: '0', reimbursementTotal: '0', entryCount: 1 },
    ]);
    expect(body.data.categories).toEqual([
      { currency: 'EUR', categoryId: lodging, categoryName: 'Lodging', isSystem: false, spent: '150.0000' },
      { currency: 'EUR', categoryId: food, categoryName: 'Trip food', isSystem: false, spent: '20.0000' },
      { currency: 'RSD', categoryId: null, categoryName: null, isSystem: false, spent: '3800.4200' },
    ]);
  });
  await owner.get(`/api/transactions/${hotel.id}`).expect(200).expect(({ body }) =>
    expect(body.data).toMatchObject({ amount: '180.0000', categoryId: lodging, projectId: project, eventId: event }));
  await owner.get(`/api/projects/${project}`).expect(200).expect(({ body }) => expect(body.data.spent).toBe('150.0000'));
  await owner.get(`/api/accounts/${eur}`).expect(200).expect(({ body }) => expect(body.data.currentBalance).toBe(balance));
  await owner.get(`/api/events/${event}/entries?limit=1`).expect(200).expect(({ body }) => expect(body.data).toHaveLength(1));

  await other.get(`/api/events/${event}`).expect(404);
  await other.get(`/api/events/${event}/entries`).expect(404);
  await other.put(`/api/events/transactions/${hotel.id}`).send({ eventId: foreignEvent }).expect(404);
  await assign(hotel.id, foreignEvent).expect(404);
  await owner.post('/api/transactions').send({
    kind: 'expense', currency: 'EUR', occurredAt: '2026-11-19T12:00:00Z',
    amount: '1', sourceAccountId: eur, eventId: foreignEvent,
  }).expect(404);
  await owner.get(`/api/accounts/${eur}`).expect(200).expect(({ body }) => expect(body.data.currentBalance).toBe(balance));

  await owner.patch(`/api/transactions/${dinner.id}`).send({ categoryId: lodging }).expect(200);
  await owner.delete(`/api/transactions/${manualRefund.id}`).expect(204);
  await assign(hotel.id, secondEvent).expect(204);
  await assign(taxi.id, null).expect(204);
  await owner.get(`/api/events/${event}`).expect(200).expect(({ body }) =>
    expect(body.data.categories).toEqual([{ currency: 'EUR', categoryId: lodging, categoryName: 'Lodging', isSystem: false, spent: '25.0000' }]));
  await owner.get(`/api/events/${secondEvent}`).expect(200).expect(({ body }) =>
    expect(body.data.totals).toMatchObject([{ currency: 'EUR', spent: '150.0000', refundTotal: '30.0000' }]));
});

it('filters assignable uncategorized rows before pagination and removes assigned entries', async () => {
  const account = async (name: string) => (await owner.post('/api/accounts')
    .send({ name, kind:'cash', currency:'EUR', openingBalance:'1000' }).expect(201)).body.data.id as string;
  const wallet = await account('Unassigned cash');
  const reserve = await account('Other cash');
  const categoryId = (await owner.post('/api/categories').send({ name:'Market', kind:'expense' }).expect(201)).body.data.id;
  const create = async (overrides: Record<string, unknown> = {}) => (await owner.post('/api/transactions').send({
    currency:'EUR', amount:'10', kind:'expense', occurredAt:'2026-10-03T12:00:00Z',
    description:'Market stall', sourceAccountId:wallet, ...overrides,
  }).expect(201)).body.data.id as string;
  const expense = await create();
  const incoming = {sourceAccountId:null, destinationAccountId:wallet};
  const income = await create({...incoming, kind:'income', occurredAt:'2026-10-04T12:00:00Z'});
  await create({...incoming, kind:'reimbursement', amount:'1', originalTransactionId:expense});
  await create({kind:'transfer', destinationAccountId:reserve});
  await create({isLending:true, loanBorrower:'Sam'});
  await create({categoryId});
  await create({sourceAccountId:reserve});
  await create({description:'Bus'});
  await create({occurredAt:'2026-11-02T12:00:00Z'});
  await owner.delete('/api/transactions/' + await create()).expect(204);

  const filters = {accountId:wallet, uncategorized:true, includeVoided:true, search:'market',
    from:'2026-10-01T00:00:00Z', to:'2026-11-01T00:00:00Z', limit:1, sort:'occurredAt', direction:'desc'};
  const list = async (offset = 0) => (await owner.get('/api/transactions').query({...filters,offset}).expect(200)).body;
  expect(await list()).toMatchObject({meta:{total:2}, data:[{id:income}]});
  expect(await list(1)).toMatchObject({meta:{total:2}, data:[{id:expense}]});
  expect((await other.get('/api/transactions').query(filters).expect(200)).body.data).toEqual([]);
  await owner.post('/api/transactions/bulk-assign').send({action:'category', transactionIds:[expense], categoryId}).expect(204);
  expect(await list()).toMatchObject({meta:{total:1}, data:[{id:income}]});
});
