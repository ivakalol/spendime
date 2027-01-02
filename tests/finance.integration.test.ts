import type { Express } from 'express';
import type pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/server/app.js';
import { loadConfig, type AppConfig } from '../src/server/config.js';
import { assertSafeRuntimeRole, createPool } from '../src/server/db/pool.js';
import { withUserTransaction } from '../src/server/db/transactions.js';

describe('financial CRUD and analytics with PostgreSQL RLS', () => {
  let app: Express;
  let pool: pg.Pool;
  let config: AppConfig;
  let agentA: ReturnType<typeof request.agent>;
  let agentB: ReturnType<typeof request.agent>;
  const unique = `${Date.now()}-${crypto.randomUUID()}`;
  const emailA = `finance-a-${unique}@example.test`;
  const emailB = `finance-b-${unique}@example.test`;
  const password = 'Correct-Horse-47!';
  let userA: string;
  let userB: string;
  let bankId: string;
  let cashId: string;
  let foreignAccountId: string;
  let categoryId: string;
  let standardExpenseId: string;
  let appreciatingAssetId: string;
  let liabilityId: string;
  let recurringId: string;

  beforeAll(async () => {
    config = loadConfig({ ...process.env, NODE_ENV: 'test', COOKIE_SECURE: 'never', AUTH_RATE_LIMIT_MAX: '100' });
    pool = createPool(config.databaseUrl, 3);
    await assertSafeRuntimeRole(pool);
    app = createApp(pool, config);
    agentA = request.agent(app);
    agentB = request.agent(app);
    const a = await agentA.post('/api/auth/register').send({ email: emailA, password, displayName: 'Finance A' }).expect(201);
    const b = await agentB.post('/api/auth/register').send({ email: emailB, password, displayName: 'Finance B' }).expect(201);
    userA = a.body.data.user.id;
    userB = b.body.data.user.id;
    await pool.query("UPDATE users SET timezone='Europe/Sofia' WHERE id=$1", [userA]);
  });

  afterAll(async () => {
    if (pool) {
      for (const id of [userA, userB].filter(Boolean)) {
        await withUserTransaction(pool, id, (client) =>
          client.query('DELETE FROM asset_contributions WHERE user_id=$1', [id]));
      }
      await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [[userA, userB].filter(Boolean)]);
      await pool.end();
    }
  });

  it('supports account CRUD, balances, archival, and cross-user isolation', async () => {
    bankId = (await agentA.post('/api/accounts').send({
      name: 'DSK', kind: 'checking', currency: 'EUR', openingBalance: '5000.00',
    }).expect(201)).body.data.id;
    cashId = (await agentA.post('/api/accounts').send({
      name: 'Cash', kind: 'cash', currency: 'EUR', openingBalance: '0.00',
    }).expect(201)).body.data.id;
    foreignAccountId = (await agentB.post('/api/accounts').send({
      name: 'Foreign', kind: 'cash', currency: 'EUR', openingBalance: '100.00',
    }).expect(201)).body.data.id;

    await agentA.patch(`/api/accounts/${bankId}`).send({ institution: 'DSK Bank' }).expect(200)
      .expect(({ body }) => expect(body.data.institution).toBe('DSK Bank'));
    await agentB.get(`/api/accounts/${bankId}`).expect(404);

    const archiveId = (await agentA.post('/api/accounts').send({
      name: 'Old account', kind: 'other', currency: 'EUR', openingBalance: '0',
    }).expect(201)).body.data.id;
    await agentA.delete(`/api/accounts/${archiveId}`).expect(204);
    await agentA.get(`/api/accounts/${archiveId}`).expect(200)
      .expect(({ body }) => expect(body.data.isArchived).toBe(true));
    await agentA.get('/api/dashboard?timeframe=daily').expect(200)
      .expect(({ body }) => expect(body.data.accountBalances.some((account: any) => account.accountId === archiveId)).toBe(false));
    await agentA.post(`/api/accounts/${archiveId}/restore`).expect(200)
      .expect(({ body }) => expect(body.data.isArchived).toBe(false));
    await agentA.get('/api/dashboard?timeframe=daily').expect(200)
      .expect(({ body }) => expect(body.data.accountBalances.some((account: any) => account.accountId === archiveId)).toBe(true));
    await agentA.delete(`/api/accounts/${archiveId}`).expect(204);
    await agentA.delete(`/api/accounts/${archiveId}/permanent`).expect(204);
    await agentA.get(`/api/accounts/${archiveId}`).expect(404);
  });

  it('persists category ordering, appends new categories and rejects invalid or foreign orders', async () => {
    const defaults = (await agentA.get('/api/categories?includeArchived=true').expect(200)).body.data.map((item:any)=>item.id);
    const firstAdded = (await agentA.post('/api/categories').send({name:'First custom category',kind:'expense'}).expect(201)).body.data.id;
    const original = (await agentA.get('/api/categories?includeArchived=true').expect(200)).body.data.map((item:any)=>item.id);
    expect(original).toEqual([...defaults,firstAdded]);
    const foreign = (await agentB.get('/api/categories?includeArchived=true').expect(200)).body.data.map((item:any)=>item.id);
    const ordered = [...original].reverse();
    await agentA.patch('/api/categories/order').send({ids:ordered}).expect(200);
    expect((await agentA.get('/api/categories').expect(200)).body.data.map((item:any)=>item.id)).toEqual(ordered);
    expect((await agentB.get('/api/categories').expect(200)).body.data.map((item:any)=>item.id)).toEqual(foreign);
    await agentA.patch('/api/categories/order').send({ids:foreign}).expect(409);
    await agentA.patch('/api/categories/order').send({ids:ordered.slice(1)}).expect(409);
    await agentA.patch('/api/categories/order').send({ids:[ordered[0],...ordered.slice(0,-1)]}).expect(409);
    expect((await agentA.get('/api/categories').expect(200)).body.data.map((item:any)=>item.id)).toEqual(ordered);
    const added=(await agentA.post('/api/categories').send({name:'Order test',kind:'expense'}).expect(201)).body.data.id;
    expect((await agentA.get('/api/categories').expect(200)).body.data.map((item:any)=>item.id)).toEqual([...ordered,added]);
    await agentA.delete(`/api/categories/${ordered[0]}`).expect(204);
    expect((await agentA.get('/api/categories?includeArchived=false').expect(200)).body.data.map((item:any)=>item.id)).toEqual([...ordered.slice(1),added]);
    await agentA.post(`/api/categories/${ordered[0]}/restore`).expect(200);
    expect((await agentA.get('/api/categories').expect(200)).body.data.map((item:any)=>item.id)).toEqual([...ordered,added]);
  });

  it('customizes user-owned defaults and restores or deletes archived categories', async () => {
    const defaults = await agentA.get('/api/categories').expect(200);
    expect(defaults.body.data.some((category: any) => category.name === 'Food' && category.isSystem)).toBe(true);
    const systemId = defaults.body.data.find((category: any) => category.name==='Medicine').id;
    await agentA.patch(`/api/categories/${systemId}`).send({ name: 'Healthcare',color:'#112233' }).expect(200);
    expect((await agentB.get('/api/categories').expect(200)).body.data.some((item:any)=>item.name==='Medicine')).toBe(true);
    await agentB.patch(`/api/categories/${systemId}`).send({name:'Unauthorized'}).expect(404);
    await agentA.delete(`/api/categories/${systemId}/permanent`).expect(409);
    await agentA.delete(`/api/categories/${systemId}`).expect(204);
    await agentA.post(`/api/categories/${systemId}/restore`).expect(200);

    categoryId = (await agentA.post('/api/categories').send({
      name: 'Learning', kind: 'expense', color: '#123456',
    }).expect(201)).body.data.id;
    await agentA.patch(`/api/categories/${categoryId}`).send({ icon: 'book' }).expect(200);
    await agentB.get(`/api/categories/${categoryId}`).expect(404);

    const archiveId = (await agentA.post('/api/categories').send({ name: 'Temporary', kind: 'both' }).expect(201)).body.data.id;
    await agentA.delete(`/api/categories/${archiveId}`).expect(204);
    await agentA.patch(`/api/categories/${archiveId}`).send({name:'Archived edit'}).expect(409);
    await agentB.post(`/api/categories/${archiveId}/restore`).expect(404);
    await agentB.delete(`/api/categories/${archiveId}/permanent`).expect(404);
    await agentA.post(`/api/categories/${archiveId}/restore`).expect(200);
    await agentA.delete(`/api/categories/${archiveId}`).expect(204);
    await agentA.delete(`/api/categories/${archiveId}/permanent`).expect(204);
    await agentA.get(`/api/categories/${archiveId}`).expect(404);
  });

  it('creates standard, income, amortized, and atomic transfer transactions', async () => {
    const occurredAt = '2026-01-01T22:30:00.000Z'; // Jan 2 in Europe/Sofia.
    standardExpenseId = (await agentA.post('/api/transactions').send({
      kind: 'expense', sourceAccountId: bankId, categoryId, amount: '29.99',
      currency: 'EUR', occurredAt, description: 'Late local expense',
    }).expect(201)).body.data.id;
    await agentA.post('/api/transactions').send({
      kind: 'income', destinationAccountId: bankId, amount: '100.00', currency: 'EUR', occurredAt,
    }).expect(201);
    const amortized = await agentA.post('/api/transactions').send({
      kind: 'expense', method: 'amortized', sourceAccountId: bankId, categoryId,
      amount: '1200.00', currency: 'EUR', occurredAt,
      amortizationStart: '2026-01-02', amortizationEnd: '2027-01-01',
    }).expect(201);
    expect(amortized.body.data.dailyImpact).toBe('3.287671');

    await agentA.post('/api/transactions').send({
      kind: 'expense', method: 'amortized', sourceAccountId: bankId,
      amount: '10.00', currency: 'EUR', occurredAt,
      amortizationStart: '2026-02-02', amortizationEnd: '2026-02-01',
    }).expect(400);
    await agentA.post('/api/transactions').send({
      kind: 'transfer', sourceAccountId: bankId, destinationAccountId: cashId,
      amount: '500.00', currency: 'EUR', occurredAt,
    }).expect(201);
    await agentA.post('/api/transactions').send({
      kind: 'transfer', sourceAccountId: foreignAccountId, destinationAccountId: cashId,
      amount: '1.00', currency: 'EUR', occurredAt,
    }).expect(404);
    await agentA.patch(`/api/transactions/${standardExpenseId}`).send({ description: 'Updated note' }).expect(200);
    await agentB.get(`/api/transactions/${standardExpenseId}`).expect(404);

    const foodId = (await agentA.get('/api/categories').expect(200)).body.data
      .find((item: any) => item.name === 'Food').id;
    const editableId = (await agentA.post('/api/transactions').send({
      kind: 'expense', sourceAccountId: bankId, categoryId, amount: '20.00',
      currency: 'EUR', occurredAt,
    }).expect(201)).body.data.id;
    await agentA.patch(`/api/transactions/${editableId}`).send({
      sourceAccountId: cashId, categoryId: foodId,
    }).expect(200).expect(({ body }) => expect(body.data).toMatchObject({
      sourceAccountId: cashId, categoryId: foodId,
    }));
    await agentA.get(`/api/accounts/${bankId}`).expect(200)
      .expect(({ body }) => expect(body.data.currentBalance).toBe('3370.0100'));
    await agentA.get(`/api/accounts/${cashId}`).expect(200)
      .expect(({ body }) => expect(body.data.currentBalance).toBe('480.0000'));
    await agentA.delete(`/api/transactions/${editableId}?reason=correction`).expect(204);
    await agentA.get(`/api/accounts/${cashId}`).expect(200)
      .expect(({ body }) => expect(body.data.currentBalance).toBe('500.0000'));
  });

  it('paginates, filters, and whitelist-sorts transaction history', async () => {
    const response = await agentA.get(
      `/api/transactions?accountId=${bankId}&categoryId=${categoryId}&kind=expense&limit=1&offset=0&sort=amount&direction=asc`,
    ).expect(200);
    expect(response.body.data).toHaveLength(1);
    expect(response.body.meta).toMatchObject({ limit: 1, offset: 0, total: 2 });
    await agentA.get('/api/transactions?sort=amount;DROP%20TABLE%20users').expect(400);
  });

  it('preserves exact decimal arithmetic without binary floating-point conversion', async () => {
    for (const amount of ['0.10', '0.20']) {
      await agentA.post('/api/transactions').send({
        kind: 'expense', sourceAccountId: bankId, categoryId, amount,
        currency: 'EUR', occurredAt: '2026-01-03T10:00:00.000Z',
      }).expect(201);
    }
    const dashboard = await agentA.get('/api/dashboard?timeframe=daily&anchor=2026-01-03').expect(200);
    expect(dashboard.body.data.cashFlow.find((row: any) => row.currency === 'EUR').actualSpending).toBe('0.3000');
  });

  it('supports appreciating, depreciating, and custom assets with DCA history', async () => {
    appreciatingAssetId = (await agentA.post('/api/assets').send({
      name: 'VWCE', classification: 'appreciating', currency: 'EUR',
      acquisitionDate: '2025-01-01', initialContribution: '2000.00', currentValue: '2000.00',
    }).expect(201)).body.data.id;
    await agentA.post(`/api/assets/${appreciatingAssetId}/contributions`).send({
      amount: '100.00', currency: 'EUR', contributedAt: '2026-01-02T10:00:00.000Z',
      sourceAccountId: bankId, currentValue: '2200.00', note: 'DCA 2',
    }).expect(201);
    const final = await agentA.post(`/api/assets/${appreciatingAssetId}/contributions`).send({
      amount: '100.00', currency: 'EUR', contributedAt: '2026-01-02T11:00:00.000Z',
      currentValue: '2340.00', note: 'DCA 3',
    }).expect(201);
    expect(final.body.data.asset).toMatchObject({
      cumulativePrincipal: '2200.0000', currentValue: '2340.0000',
      absoluteReturn: '140.0000', percentageReturn: '6.363636',
    });
    const contributions = await agentA.get(`/api/assets/${appreciatingAssetId}/contributions`).expect(200);
    expect(contributions.body.meta.total).toBe(3);

    await agentA.post('/api/assets').send({
      name: 'Laptop', classification: 'depreciating', currency: 'EUR', acquisitionDate: '2025-01-01',
      initialContribution: '1000.00', currentValue: '800.00', depreciation: 'straight_line',
      usefulLifeDays: 1095, residualValue: '100.00',
    }).expect(201);
    await agentA.post('/api/assets').send({
      name: 'Collectible', classification: 'custom', currency: 'EUR', acquisitionDate: '2025-02-01',
      initialContribution: '50.00', currentValue: '50.00',
    }).expect(201);
    await agentB.get(`/api/assets/${appreciatingAssetId}`).expect(404);
  });

  it('uses the valuation trigger once per current-value update and preserves history', async () => {
    const before = await agentA.get(`/api/assets/${appreciatingAssetId}/valuations`).expect(200);
    await agentA.post(`/api/assets/${appreciatingAssetId}/valuations`).send({
      value: '2340.00', note: 'Same-value observation', setAsCurrent: true,
    }).expect(201);
    await agentA.patch(`/api/assets/${appreciatingAssetId}`).send({ currentValue: '2350.00' }).expect(200);
    const after = await agentA.get(`/api/assets/${appreciatingAssetId}/valuations`).expect(200);
    expect(after.body.meta.total).toBe(before.body.meta.total + 2);
    const latest = after.body.data[0];
    await agentA.patch(`/api/assets/${appreciatingAssetId}/valuations/${latest.id}`).send({
      value: '2360.00', note: 'Corrected valuation',
    }).expect(200).expect(({ body }) => expect(body.data).toMatchObject({
      id: latest.id, value: '2360.0000', note: 'Corrected valuation',
    }));
    const correctedAsset = await agentA.get(`/api/assets/${appreciatingAssetId}`).expect(200);
    expect(correctedAsset.body.data.currentValue).toBe('2360.0000');
    const correctedHistory = await agentA.get(`/api/assets/${appreciatingAssetId}/valuations`).expect(200);
    expect(correctedHistory.body.meta.total).toBe(after.body.meta.total);
  });

  it('supports liability CRUD without inventing a repayment engine', async () => {
    liabilityId = (await agentA.post('/api/liabilities').send({
      name: 'Student loan', lender: 'Bank', currency: 'EUR', originalPrincipal: '1000.00',
      outstandingBalance: '900.00', annualInterestRate: '4.500000', openedOn: '2025-01-01',
    }).expect(201)).body.data.id;
    await agentA.patch(`/api/liabilities/${liabilityId}`).send({ outstandingBalance: '850.00' }).expect(200)
      .expect(({ body }) => expect(body.data.outstandingBalance).toBe('850.0000'));
    await agentB.get(`/api/liabilities/${liabilityId}`).expect(404);
  });

  it('adjusts debt and estimated investment values on creation, edits and reversal',async()=>{
    const base={sourceAccountId:cashId,currency:'EUR',occurredAt:'2041-01-03T12:00:00Z',amount:'25'};
    const debt=async()=>Number((await agentA.get('/api/liabilities/'+liabilityId)).body.data.outstandingBalance);
    const payment=(await agentA.post('/api/transactions').send({...base,kind:'liability_payment',liabilityId}).expect(201)).body.data;
    expect(await debt()).toBe(825);
    await agentA.patch('/api/transactions/'+payment.id).send({amount:'850'}).expect(200);
    expect(await debt()).toBe(0);
    await agentA.patch('/api/transactions/'+payment.id).send({amount:'851'}).expect(400);
    await agentA.delete('/api/transactions/'+payment.id).expect(204);
    expect(await debt()).toBe(850);
    const value=async()=>Number((await agentA.get('/api/assets/'+appreciatingAssetId)).body.data.currentValue);
    const before=await value();
    const buy=(await agentA.post('/api/transactions').send({...base,kind:'asset_purchase',assetId:appreciatingAssetId}).expect(201)).body.data;
    expect(await value()).toBe(before+25);
    await agentA.delete('/api/transactions/'+buy.id).expect(204);
    expect(await value()).toBe(before);
  });

  it('supports recurring templates and pausing without a scheduler', async () => {
    recurringId = (await agentA.post('/api/recurring-rules').send({
      name: 'Subscription', kind: 'expense', sourceAccountId: bankId, categoryId,
      amount: '9.99', currency: 'EUR', intervalCount: 1, intervalUnit: 'month',
      startsOn: '2026-01-01', nextDueOn: '2026-02-01',
    }).expect(201)).body.data.id;
    await agentA.patch(`/api/recurring-rules/${recurringId}`).send({ amount: '10.99' }).expect(200);
    await agentB.get(`/api/recurring-rules/${recurringId}`).expect(404);
    await agentA.delete(`/api/recurring-rules/${recurringId}`).expect(204);
    await agentA.get(`/api/recurring-rules/${recurringId}`).expect(200)
      .expect(({ body }) => expect(body.data.isActive).toBe(false));
  });

  it('separates cash, utility, transfers, investments, liabilities, and local-day buckets', async () => {
    const jan1 = await agentA.get('/api/dashboard?timeframe=daily&anchor=2026-01-01').expect(200);
    expect(jan1.body.data.cashFlow).toEqual([]);

    const jan2 = await agentA.get('/api/dashboard?timeframe=daily&anchor=2026-01-02').expect(200);
    const fullHistory = await agentA.get('/api/dashboard?timeframe=custom&from=2023-01-01&to=2026-01-02').expect(200);
    expect(fullHistory.body.data.bounds.startLocal).toBe('2023-01-01');
    expect(fullHistory.body.data.cashFlow.find((row: any) => row.currency === 'EUR')).toBeDefined();
    const cash = jan2.body.data.cashFlow.find((row: any) => row.currency === 'EUR');
    expect(cash).toMatchObject({
      actualSpending: '1229.9900', actualIncome: '100.0000', ordinaryNetCashFlow: '-1129.9900',
      assetPurchases: '100.0000',
    });
    expect(jan2.body.data.utilityImpact.find((row: any) => row.currency === 'EUR').utilityAdjustedCost)
      .toBe('33.277671');
    expect(jan2.body.data.liabilitySummary.find((row: any) => row.currency === 'EUR').outstandingBalance)
      .toBe('850.0000');
    const bank = jan2.body.data.accountBalances.find((row: any) => row.accountId === bankId);
    expect(bank.currentBalance).toBe('3269.7100');
    expect(cash.actualIncome).toBe('100.0000'); // Asset appreciation is not cash income.
  });

  it('totals each Activity day across pages and accounts without counting transfers', async () => {
    const category=(await agentA.post('/api/categories').send({name:'Day totals',kind:'both'}).expect(201)).body.data.id;
    const open=async(name:string)=>(await agentA.post('/api/accounts').send({name,kind:'checking',currency:'EUR',openingBalance:'500.00'}).expect(201)).body.data.id;
    const everyday=await open('Totals everyday'),reserve=await open('Totals reserve');
    const post=(body:object)=>agentA.post('/api/transactions').send({currency:'EUR',...body}).expect(201);
    // 22:30 UTC belongs to the next day in Sofia.
    await post({kind:'expense',sourceAccountId:everyday,categoryId:category,amount:'10.25',occurredAt:'2024-03-04T22:30:00Z'});
    await post({kind:'expense',sourceAccountId:everyday,categoryId:category,amount:'20.00',occurredAt:'2024-03-05T09:00:00Z'});
    await post({kind:'income',destinationAccountId:everyday,categoryId:category,amount:'5.00',occurredAt:'2024-03-05T10:00:00Z'});
    await post({kind:'transfer',sourceAccountId:everyday,destinationAccountId:reserve,amount:'100.00',occurredAt:'2024-03-05T11:00:00Z'});
    const range='dayTotals=true&from=2024-03-01T00:00:00Z&to=2024-03-10T00:00:00Z';
    for(const offset of [0,1,3]) {
      const page=(await agentA.get(`/api/transactions?${range}&limit=1&offset=${offset}`).expect(200)).body;
      expect(page.data).toHaveLength(1);
      expect(page.meta.days).toEqual([{day:'2024-03-05',currency:'EUR',amount:'-25.2500'}]);
    }
    const days=async(extra:string)=>(await agentA.get(`/api/transactions?${range}${extra}`).expect(200)).body.meta.days;
    expect(await days(`&accountId=${reserve}`)).toEqual([{day:'2024-03-05',currency:'EUR',amount:'100.0000'}]);
    expect(await days(`&accountId=${everyday}`)).toEqual([{day:'2024-03-05',currency:'EUR',amount:'-125.2500'}]);
    expect(await days('&kind=income')).toEqual([{day:'2024-03-05',currency:'EUR',amount:'5.0000'}]);
    expect(await days('&sort=amount')).toBeUndefined();
    expect((await agentA.get('/api/transactions?limit=1').expect(200)).body.meta.days).toBeUndefined();
    expect((await agentB.get(`/api/transactions?${range}`).expect(200)).body).toMatchObject({data:[],meta:{total:0}});
  });

  it('rebuilds balance and lending history only from recorded dates', async () => {
    const agent=request.agent(app);
    const user=(await agent.post('/api/auth/register').send({email:`history-${unique}@example.test`,password,displayName:'History'}).expect(201)).body.data.user.id;
    try {
      await pool.query("UPDATE users SET timezone='Europe/Sofia' WHERE id=$1",[user]);
      const open=async(name:string,openingBalance:string)=>(await agent.post('/api/accounts').send({name,kind:'checking',currency:'EUR',openingBalance}).expect(201)).body.data.id;
      const main=await open('Main','1000.00'),second=await open('Second','50.00');
      const post=async(body:object)=>(await agent.post('/api/transactions').send({currency:'EUR',...body}).expect(201)).body.data.id;
      await post({kind:'expense',sourceAccountId:main,amount:'100.00',occurredAt:'2025-02-10T09:15:00Z'});
      const loan=await post({kind:'expense',isLending:true,loanBorrower:'Ana',sourceAccountId:main,amount:'80.00',occurredAt:'2025-02-11T09:00:00Z'});
      await post({kind:'reimbursement',destinationAccountId:main,originalTransactionId:loan,amount:'30.00',occurredAt:'2025-02-12T09:00:00Z'});
      await post({kind:'transfer',sourceAccountId:main,destinationAccountId:second,amount:'200.00',occurredAt:'2025-02-13T09:00:00Z'});
      const trends=async(from:string,to:string)=>(await agent.get(`/api/dashboard?timeframe=custom&from=${from}&to=${to}`).expect(200)).body.data.trends;
      const february=await trends('2025-02-01','2025-02-28');
      expect(february.history).toEqual([
        {currency:'EUR',day:'2025-02-10',balance:'900.0000'},
        {currency:'EUR',day:'2025-02-11',balance:'820.0000'},
        {currency:'EUR',day:'2025-02-12',balance:'850.0000'},
        // Second was first used here, so its opening amount joins on this day.
        {currency:'EUR',day:'2025-02-13',balance:'900.0000'},
      ]);
      expect(february.lent).toEqual([
        {currency:'EUR',day:'2025-02-11',amount:'80.0000'},
        {currency:'EUR',day:'2025-02-12',amount:'50.0000'},
      ]);
      expect((await trends('2025-01-01','2025-01-31')).history).toEqual([]);
      // Later ranges open with the carried balance, and a single day moves by local hour.
      expect((await trends('2025-03-01','2025-03-31')).history).toEqual([{currency:'EUR',day:'2025-03-01',balance:'900.0000'}]);
      expect((await trends('2025-02-10','2025-02-10')).history).toEqual([
        {currency:'EUR',day:'2025-02-10T00',balance:'1000.0000'},{currency:'EUR',day:'2025-02-10T11',balance:'900.0000'},
      ]);
      const today=(await agent.get('/api/dashboard?timeframe=monthly').expect(200)).body.data;
      expect(today.trends.history.at(-1).balance).toBe(today.balanceTotals[0].balance);
    } finally { await pool.query('DELETE FROM users WHERE id=$1',[user]); }
  });

  it('deletes a used default category without deleting transactions or recurring payments',async()=>{
    const id=(await agentA.get('/api/categories').expect(200)).body.data.find((item:any)=>item.name==='Healthcare').id;
    const account=(await agentA.post('/api/accounts').send({name:'Category deletion balance',kind:'checking',currency:'EUR',openingBalance:'100.00'}).expect(201)).body.data.id;
    const transaction=(await agentA.post('/api/transactions').send({kind:'expense',sourceAccountId:account,categoryId:id,amount:'12.00',currency:'EUR',occurredAt:'2026-09-27T12:00:00Z'}).expect(201)).body.data.id;
    const rule=(await agentA.post('/api/recurring-rules').send({name:'Keep recurring payment',kind:'expense',sourceAccountId:account,categoryId:id,amount:'3.00',currency:'EUR',intervalCount:1,intervalUnit:'month',startsOn:'2026-10-01',nextDueOn:'2026-10-01'}).expect(201)).body.data.id;
    await withUserTransaction(pool,userA,client=>client.query(`INSERT INTO bank_category_rules(user_id,merchant_key,direction,category_id,source) VALUES($1,'test merchant','debit',$2,'explicit')`,[userA,id]));
    await agentA.patch(`/api/categories/${id}`).send({kind:'income'}).expect(409);
    await agentA.patch(`/api/categories/${id}`).send({kind:'both'}).expect(200);
    const before=(await agentA.get(`/api/accounts/${account}`).expect(200)).body.data.currentBalance;
    await agentA.delete(`/api/categories/${id}`).expect(204);
    await agentA.delete(`/api/categories/${id}/permanent`).expect(204);
    expect((await agentA.get(`/api/transactions/${transaction}`).expect(200)).body.data).toMatchObject({categoryId:null,amount:'12.0000',voidedAt:null});
    expect((await agentA.get(`/api/recurring-rules/${rule}`).expect(200)).body.data).toMatchObject({categoryId:null,isActive:true});
    expect((await agentA.get(`/api/accounts/${account}`).expect(200)).body.data.currentBalance).toBe(before);
    const rules=await withUserTransaction(pool,userA,async client=>(await client.query('SELECT id FROM bank_category_rules WHERE category_id=$1',[id])).rows);
    expect(rules).toHaveLength(0);
  });

  it('voids rather than hard-deletes transactions and removes their analytical impact', async () => {
    await agentA.delete(`/api/transactions/${standardExpenseId}?reason=mistake`).expect(204);
    const historical = await agentA.get(`/api/transactions/${standardExpenseId}`).expect(200);
    expect(historical.body.data.voidedAt).toBeTruthy();
    const dashboard = await agentA.get('/api/dashboard?timeframe=daily&anchor=2026-01-02').expect(200);
    expect(dashboard.body.data.cashFlow.find((row: any) => row.currency === 'EUR').actualSpending).toBe('1200.0000');

    const occurredAt = '2026-01-04T10:00:00.000Z';
    const reversalCases = [
      { kind: 'expense', sourceAccountId: bankId, categoryId },
      { kind: 'income', destinationAccountId: cashId },
      { kind: 'transfer', sourceAccountId: bankId, destinationAccountId: cashId },
      { kind: 'asset_purchase', sourceAccountId: bankId, assetId: appreciatingAssetId },
      { kind: 'asset_sale', destinationAccountId: cashId, assetId: appreciatingAssetId },
      { kind: 'liability_drawdown', destinationAccountId: cashId, liabilityId },
      { kind: 'liability_payment', sourceAccountId: bankId, liabilityId },
      { kind: 'adjustment', sourceAccountId: bankId },
    ];
    for (const transaction of reversalCases) {
      const beforeBank = (await agentA.get(`/api/accounts/${bankId}`).expect(200)).body.data.currentBalance;
      const beforeCash = (await agentA.get(`/api/accounts/${cashId}`).expect(200)).body.data.currentBalance;
      const beforePrincipal = transaction.kind === 'asset_purchase'
        ? (await agentA.get(`/api/assets/${appreciatingAssetId}`).expect(200)).body.data.cumulativePrincipal
        : null;
      const id = (await agentA.post('/api/transactions').send({
        ...transaction, amount: '7.00', currency: 'EUR', occurredAt,
      }).expect(201)).body.data.id;
      await agentA.delete(`/api/transactions/${id}?reason=reversal-test`).expect(204);
      await agentA.get(`/api/accounts/${bankId}`).expect(200)
        .expect(({ body }) => expect(body.data.currentBalance).toBe(beforeBank));
      await agentA.get(`/api/accounts/${cashId}`).expect(200)
        .expect(({ body }) => expect(body.data.currentBalance).toBe(beforeCash));
      if (beforePrincipal) {
        await agentA.get(`/api/assets/${appreciatingAssetId}`).expect(200)
          .expect(({ body }) => expect(body.data.cumulativePrincipal).toBe(beforePrincipal));
      }
    }
  });
  it('converts existing expenses to spread costs and regular payments without charging twice', async () => {
    const account = (await agentA.post('/api/accounts').send({ name: 'Conversion test', kind: 'checking', currency: 'EUR', openingBalance: '200.20' }).expect(201)).body.data.id;
    const expense = (await agentA.post('/api/transactions').send({ kind: 'expense', sourceAccountId: account, amount: '20.20', currency: 'EUR', occurredAt: '2026-01-31T12:00:00Z' }).expect(201)).body.data.id;
    const balance = (await agentA.get(`/api/accounts/${account}`).expect(200)).body.data.currentBalance;
    await agentA.patch(`/api/transactions/${expense}`).send({ method: 'amortized', amortizationStart: '2026-01-31', amortizationEnd: '2026-02-09' }).expect(200)
      .expect(({ body }) => expect(body.data).toMatchObject({ method: 'amortized', dailyImpact: '2.020000' }));
    const rulesBefore = (await agentA.get('/api/recurring-rules?includeInactive=true').expect(200)).body.data.length;
    const paymentSchedule = { name: 'ChatGPT', intervalCount: 1, intervalUnit: 'month', startsOn: '2026-01-31', nextDueOn: '2026-02-28' };
    await agentB.patch(`/api/transactions/${expense}`).send({ method: 'recurring', paymentSchedule }).expect(404);
    // Invalid transaction dates must roll back the newly inserted schedule too.
    await agentA.patch(`/api/transactions/${expense}`).send({ method: 'recurring', paymentSchedule }).expect(400);
    expect((await agentA.get('/api/recurring-rules?includeInactive=true').expect(200)).body.data).toHaveLength(rulesBefore);
    const conversion = { method: 'recurring', amortizationStart: null, amortizationEnd: null, paymentSchedule };
    const recurring = (await agentA.patch(`/api/transactions/${expense}`).send(conversion).expect(200)).body.data;
    expect(recurring.method).toBe('recurring');
    expect(recurring.dailyImpact).toBeNull();
    const rule = (await agentA.get(`/api/recurring-rules/${recurring.recurringRuleId}`).expect(200)).body.data;
    expect(rule).toMatchObject({ name: 'ChatGPT', sourceAccountId: account, amount: '20.2000', nextDueOn: '2026-02-28', intervalUnit: 'month' });
    await agentA.patch(`/api/transactions/${expense}`).send(conversion).expect(409);
    expect((await agentA.get('/api/recurring-rules?includeInactive=true').expect(200)).body.data).toHaveLength(rulesBefore + 1);
    expect((await agentA.get(`/api/accounts/${account}`).expect(200)).body.data.currentBalance).toBe(balance);
    await agentA.patch(`/api/transactions/${expense}`).send({ method: 'standard', recurringRuleId: null }).expect(200);
    expect((await agentA.get(`/api/recurring-rules/${rule.id}`).expect(200)).body.data.isActive).toBe(true);
    await agentA.delete(`/api/transactions/${expense}`).expect(204);
    await agentA.delete(`/api/recurring-rules/${rule.id}`).expect(204);
  });

  it('nets shared spending against money paid back, including edits, reversals and isolation', async () => {
    const account = (await agentA.post('/api/accounts').send({ name: 'Shared dinner', kind: 'checking', currency: 'EUR', openingBalance: '200' }).expect(201)).body.data.id;
    const category = (await agentA.post('/api/categories').send({ name: 'Shared meals', kind: 'expense' }).expect(201)).body.data.id;
    const occurredAt = '2035-05-15T12:00:00Z';
    const original = (await agentA.post('/api/transactions').send({ kind: 'expense', sourceAccountId: account, categoryId: category, amount: '100', currency: 'EUR', occurredAt }).expect(201)).body.data.id;
    const receipt = (await agentA.post('/api/transactions').send({ kind: 'reimbursement', originalTransactionId: original, destinationAccountId: account, categoryId: category, amount: '80', currency: 'EUR', occurredAt }).expect(201)).body.data;
    const dashboard = async () => (await agentA.get('/api/dashboard?timeframe=monthly&anchor=2035-05-15').expect(200)).body.data;
    let report = await dashboard();
    expect(Number(report.cashFlow[0].actualSpending)).toBe(20);
    expect(Number(report.cashFlow[0].actualIncome)).toBe(0);
    expect(Number(report.cashFlow[0].ordinaryNetCashFlow)).toBe(-20);
    expect(Number(report.spendingByCategory.find((row: any) => row.categoryId === category).actualSpending)).toBe(20);
    expect(Number(report.trends.actualCashFlow[0].actualSpending)).toBe(20);
    expect(Number(report.utilityImpact[0].utilityAdjustedCost)).toBe(20);
    expect(Number((await agentA.get(`/api/accounts/${account}`).expect(200)).body.data.currentBalance)).toBe(180);
    await agentB.patch(`/api/transactions/${receipt.id}`).send({ amount: '90' }).expect(404);
    await agentA.patch(`/api/transactions/${receipt.id}`).send({ amount: '60' }).expect(200);
    expect(Number((await dashboard()).cashFlow[0].actualSpending)).toBe(40);
    await agentA.patch(`/api/transactions/${receipt.id}`).send({ kind: 'income', originalTransactionId: null, categoryId: null }).expect(200);
    report = await dashboard();
    expect(Number(report.cashFlow[0].actualSpending)).toBe(100);
    expect(Number(report.cashFlow[0].actualIncome)).toBe(60);
    await agentA.patch(`/api/transactions/${receipt.id}`).send({ kind: 'reimbursement', originalTransactionId: original, categoryId: category }).expect(200);
    await agentA.get('/api/transactions?kind=reimbursement').expect(200).expect(({ body }) => expect(body.data.some((row: any) => row.id === receipt.id)).toBe(true));
    await agentA.delete(`/api/transactions/${receipt.id}`).expect(204);
    report = await dashboard();
    expect(Number(report.cashFlow[0].actualSpending)).toBe(100);
    expect(Number(report.cashFlow[0].actualIncome)).toBe(0);
    expect(Number(report.utilityImpact[0].utilityAdjustedCost)).toBe(100);
    expect(Number((await agentA.get(`/api/accounts/${account}`).expect(200)).body.data.currentBalance)).toBe(100);
  });
  it('attributes repayments to the exact original expense and its original period', async () => {
    const account = (await agentA.post('/api/accounts').send({ name: 'Happy linked test', kind: 'checking', currency: 'EUR', openingBalance: '200' }).expect(201)).body.data.id;
    const category = (await agentA.post('/api/categories').send({ name: 'Linked meals', kind: 'expense' }).expect(201)).body.data.id;
    const expense = (await agentA.post('/api/transactions').send({ kind: 'expense', sourceAccountId: account, categoryId: category, amount: '100', currency: 'EUR', occurredAt: '2036-01-15T12:00:00Z', description: 'Happy' }).expect(201)).body.data;
    await agentA.post('/api/transactions').send({ kind: 'expense', sourceAccountId: account, categoryId: category, amount: '35', currency: 'EUR', occurredAt: '2036-01-16T12:00:00Z', description: 'Other restaurant' }).expect(201);
    const payload = { kind: 'reimbursement', originalTransactionId: expense.id, destinationAccountId: account, amount: '80', currency: 'EUR', occurredAt: '2036-02-15T12:00:00Z' };
    await agentB.post('/api/transactions').send({ ...payload, destinationAccountId: foreignAccountId }).expect(400);
    const repayment = (await agentA.post('/api/transactions').send(payload).expect(201)).body.data;
    expect(repayment.categoryId).toBe(category);
    const updated = (await agentA.get(`/api/transactions/${expense.id}`).expect(200)).body.data;
    expect(Number(updated.amount)).toBe(100);
    expect(Number(updated.netExpenseAmount)).toBe(20);
    expect(Number(updated.reimbursedAmount)).toBe(80);
    const january = (await agentA.get('/api/dashboard?timeframe=monthly&anchor=2036-01-15').expect(200)).body.data;
    expect(Number(january.cashFlow[0].actualSpending)).toBe(55);
    expect(Number(january.cashFlow[0].ordinaryNetCashFlow)).toBe(-135);
    expect(Number(january.spendingByCategory[0].actualSpending)).toBe(55);
    expect(Number(january.utilityImpact[0].utilityAdjustedCost)).toBe(55);
    const february = (await agentA.get('/api/dashboard?timeframe=monthly&anchor=2036-02-15').expect(200)).body.data;
    expect(Number(february.cashFlow[0].actualSpending)).toBe(0);
    expect(Number(february.cashFlow[0].actualIncome)).toBe(0);
    expect(Number(february.cashFlow[0].ordinaryNetCashFlow)).toBe(80);
    await agentA.post('/api/transactions').send({ ...payload, amount: '21' }).expect(400);
    await agentA.patch(`/api/transactions/${expense.id}`).send({ amount: '79' }).expect(400);
    await agentA.delete(`/api/transactions/${expense.id}`).expect(400);
    const recategorized = (await agentA.post('/api/categories').send({ name: 'Happy dining', kind: 'expense' }).expect(201)).body.data.id;
    await agentA.patch(`/api/transactions/${expense.id}`).send({ categoryId: recategorized }).expect(200);
    expect((await agentA.get(`/api/transactions/${repayment.id}`).expect(200)).body.data.categoryId).toBe(recategorized);
    await agentA.patch(`/api/transactions/${repayment.id}`).send({ amount: '70' }).expect(200);
    expect(Number((await agentA.get(`/api/transactions/${expense.id}`).expect(200)).body.data.netExpenseAmount)).toBe(30);
    await agentA.delete(`/api/transactions/${repayment.id}`).expect(204);
    expect(Number((await agentA.get(`/api/transactions/${expense.id}`).expect(200)).body.data.netExpenseAmount)).toBe(100);
    // Both requests compete for the same remaining 100, so only one may succeed.
    const concurrent = await Promise.all([agentA.post('/api/transactions').send({ ...payload, amount: '60' }), agentA.post('/api/transactions').send({ ...payload, amount: '60' })]);
    expect(concurrent.map(result => result.status).sort()).toEqual([201, 400]);
    for (const result of concurrent.filter(result => result.status === 201)) await agentA.delete(`/api/transactions/${result.body.data.id}`).expect(204);
  });
  it('links one existing received transfer to several expenses without moving the balance again', async () => {
    const account = (await agentA.post('/api/accounts').send({name:'Trip split',kind:'checking',currency:'EUR',openingBalance:'200'}).expect(201)).body.data.id;
    const expense = async (amount: string, description: string) => (await agentA.post('/api/transactions').send({kind:'expense',sourceAccountId:account,amount,currency:'EUR',occurredAt:'2037-01-10T12:00:00Z',description}).expect(201)).body.data.id;
    const hotel = await expense('100','Serbia hotel');
    const food = await expense('60','Serbia dinner');
    const receipt = (await agentA.post('/api/transactions').send({kind:'income',destinationAccountId:account,amount:'80',currency:'EUR',occurredAt:'2037-02-10T12:00:00Z',description:'Friend trip repayment'}).expect(201)).body.data.id;
    const before = (await agentA.get(`/api/accounts/${account}`).expect(200)).body.data.currentBalance;
    const shares = [{expenseId:hotel,amount:'50'},{expenseId:food,amount:'30'}];
    await agentA.patch(`/api/transactions/${receipt}`).send({kind:'reimbursement',reimbursementAllocations:shares}).expect(200);
    expect((await agentA.get(`/api/accounts/${account}`).expect(200)).body.data.currentBalance).toBe(before);
    expect(Number((await agentA.get(`/api/transactions/${hotel}`).expect(200)).body.data.netExpenseAmount)).toBe(50);
    expect(Number((await agentA.get(`/api/transactions/${food}`).expect(200)).body.data.netExpenseAmount)).toBe(30);
    const jan = (await agentA.get('/api/dashboard?timeframe=monthly&anchor=2037-01-10').expect(200)).body.data;
    expect(Number(jan.cashFlow[0].actualSpending)).toBe(80);
    const feb = (await agentA.get('/api/dashboard?timeframe=monthly&anchor=2037-02-10').expect(200)).body.data;
    expect(Number(feb.cashFlow[0].actualSpending)).toBe(0);
    expect(Number(feb.cashFlow[0].actualIncome)).toBe(0);
    await agentA.patch(`/api/transactions/${receipt}`).send({reimbursementAllocations:[{expenseId:hotel,amount:'80'},{expenseId:hotel,amount:'1'}]}).expect(400);
    await agentA.patch(`/api/transactions/${receipt}`).send({reimbursementAllocations:[{expenseId:hotel,amount:'81'}]}).expect(400);
    await agentA.patch(`/api/transactions/${hotel}`).send({amount:'49'}).expect(400);
    await agentA.patch(`/api/transactions/${receipt}`).send({reimbursementAllocations:[{expenseId:hotel,amount:'40'},{expenseId:food,amount:'40'}]}).expect(200);
    expect(Number((await agentA.get(`/api/transactions/${hotel}`).expect(200)).body.data.netExpenseAmount)).toBe(60);
    await agentA.delete(`/api/transactions/${receipt}`).expect(204);
    expect(Number((await agentA.get(`/api/transactions/${hotel}`).expect(200)).body.data.netExpenseAmount)).toBe(100);
    expect(Number((await agentA.get(`/api/transactions/${food}`).expect(200)).body.data.netExpenseAmount)).toBe(60);
  });
  it('tracks money lent and linked repayments without counting either as ordinary spending or income', async () => {
    const account=(await agentA.post('/api/accounts').send({name:'Lending test',kind:'checking',currency:'EUR',openingBalance:'200'}).expect(201)).body.data.id;
    const payment=(await agentA.post('/api/transactions').send({kind:'expense',sourceAccountId:account,amount:'100',currency:'EUR',occurredAt:'2038-01-10T12:00:00Z'}).expect(201)).body.data.id;
    const before=(await agentA.get(`/api/accounts/${account}`).expect(200)).body.data.currentBalance;
    await agentA.patch(`/api/transactions/${payment}`).send({isLending:true,loanBorrower:'Alex',loanDueOn:'2038-02-10'}).expect(200);
    expect((await agentA.get(`/api/accounts/${account}`).expect(200)).body.data.currentBalance).toBe(before);
    let data=(await agentA.get('/api/dashboard?timeframe=monthly&anchor=2038-01-10').expect(200)).body.data;
    expect(Number(data.cashFlow[0].actualSpending)).toBe(0);
    expect(Number(data.moneyLent.find((row:any)=>row.currency==='EUR').outstandingAmount)).toBe(100);
    const received=(await agentA.post('/api/transactions').send({kind:'income',destinationAccountId:account,amount:'40',currency:'EUR',occurredAt:'2038-02-10T12:00:00Z'}).expect(201)).body.data.id;
    await agentA.patch(`/api/transactions/${received}`).send({kind:'reimbursement',originalTransactionId:payment}).expect(200);
    expect(Number((await agentA.get(`/api/transactions/${payment}`).expect(200)).body.data.outstandingAmount)).toBe(60);
    data=(await agentA.get('/api/dashboard?timeframe=monthly&anchor=2038-02-10').expect(200)).body.data;
    expect(Number(data.cashFlow[0].actualSpending)).toBe(0);
    expect(Number(data.cashFlow[0].actualIncome)).toBe(0);
    await agentB.patch(`/api/transactions/${payment}`).send({loanBorrower:'Someone else'}).expect(404);
    await agentA.delete(`/api/transactions/${received}`).expect(204);
    expect(Number((await agentA.get(`/api/transactions/${payment}`).expect(200)).body.data.outstandingAmount)).toBe(100);
    expect((await agentA.get('/api/transactions?lending=true').expect(200)).body.data.some((row:any)=>row.id===payment)).toBe(true);
  });
  it('reconciles current balances with one Unrecorded entry and preserves opening history',async()=>{
    const account=(await agentA.post('/api/accounts').send({name:'Balance check',kind:'checking',currency:'EUR',openingBalance:'393.32'}).expect(201)).body.data.id;
    const result=await agentA.patch(`/api/accounts/${account}`).send({currentBalance:'373.32',expectedCurrentBalance:'393.32'}).expect(200);
    expect(result.body.data.currentBalance).toBe('373.3200');
    expect(result.body.data.openingBalance).toBe('393.3200');
    const entries=(await agentA.get(`/api/transactions?accountId=${account}`).expect(200)).body.data;
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({kind:'expense',amount:'20.0000',sourceAccountId:account});
    const category=(await agentA.get('/api/categories').expect(200)).body.data.find((row:any)=>row.id===entries[0].categoryId);
    expect(category.name).toBe('Unrecorded');
    await agentA.patch(`/api/accounts/${account}`).send({currentBalance:'373.32',expectedCurrentBalance:'393.32'}).expect(409);
    await agentB.patch(`/api/accounts/${account}`).send({currentBalance:'0',expectedCurrentBalance:'373.32'}).expect(404);
    await agentA.patch(`/api/accounts/${account}`).send({currentBalance:'373.32',expectedCurrentBalance:'373.32'}).expect(200);
    expect((await agentA.get(`/api/transactions?accountId=${account}`).expect(200)).body.data).toHaveLength(1);
    await agentA.patch(`/api/accounts/${account}`).send({currentBalance:'380',expectedCurrentBalance:'373.32'}).expect(200);
    const income=(await agentA.get(`/api/transactions?accountId=${account}&kind=income`).expect(200)).body.data[0];
    expect(income.amount).toBe('6.6800');
    expect(income.categoryId).toBe(entries[0].categoryId);
  });

  it('allocates one receipt across months without moving cash', async () => {
    const receipt = { kind: 'income', destinationAccountId: bankId, amount: '1000.00',
      currency: 'EUR', occurredAt: '2031-12-20T12:00:00Z' };
    const daily = async (date: string) => (await agentA.get('/api/dashboard?timeframe=daily&anchor='+date).expect(200)).body.data;
    const { id } = (await agentA.post('/api/transactions').send(receipt).expect(201)).body.data;
    await agentA.patch('/api/transactions/'+id).send({incomeMonths: 4}).expect(200);
    const first = await daily('2031-12-20');
    expect(Number(first.cashFlow[0].ordinaryNetCashFlow)).toBe(1000);
    expect(Number(first.allocatedIncome[0].amount)).toBe(250);
    for (const month of ['01','02','03']) {
      const next = await daily('2032-'+month+'-20');
      expect(Number(next.allocatedIncome[0].amount)).toBe(250);
      expect(next.cashFlow).toEqual([]);
    }
    expect((await daily('2032-04-20')).allocatedIncome).toEqual([]);
    await agentA.patch('/api/transactions/'+id).send({incomeMonths: null}).expect(200);
    expect((await daily('2031-12-20')).allocatedIncome).toEqual([]);
  });

  it('shows two bounded planned expenses without posting cash movements', async () => {
    const { id } = (await agentA.post('/api/recurring-rules').send({
      name: 'Rent plan', kind: 'expense', sourceAccountId: cashId, categoryId,
      currency: 'EUR', amount: '250', intervalCount: 1, intervalUnit: 'month',
      startsOn: '2034-02-05', nextDueOn: '2034-02-05', endsOn: '2034-03-05',
    }).expect(201)).body.data;
    for (const month of ['02', '03', '04']) {
      const { data } = (await agentA.get('/api/dashboard?timeframe=this-month&anchor=2034-'+month+'-15').expect(200)).body;
      expect(data.cashFlow).toEqual([]);
      expect(data.plannedExpenses.filter((expense: {id:string}) => expense.id === id)).toEqual(
        month === '04' ? [] : [expect.objectContaining({dueOn: '2034-'+month+'-05', amount:'250.0000'})],
      );
    }
  });

  it('settles scheduled dates once using existing or newly recorded expenses', async () => {
    const { id } = (await agentA.post('/api/recurring-rules').send({
      name: 'Rent payment', kind: 'expense', sourceAccountId: cashId, categoryId,
      currency: 'EUR', amount: '251', intervalCount: 1, intervalUnit: 'month',
      startsOn: '2035-02-05', nextDueOn: '2035-02-05', endsOn: '2035-03-05',
    }).expect(201)).body.data;
    const { id: transactionId } = (await agentA.post('/api/transactions').send({
      kind: 'expense', sourceAccountId: cashId, categoryId, currency: 'EUR',
      amount: '251', occurredAt: '2035-02-09T12:00:00Z', description: 'Rent February',
    }).expect(201)).body.data;
    const path = '/api/recurring-rules/' + id;
    const feb = path + '/occurrences/2035-02-05/payment';
    const march = path + '/occurrences/2035-03-05/payment';
    const candidates = await agentA.get(path + '/payment-candidates?search=Rent').expect(200);
    expect(candidates.body.data).toEqual([expect.objectContaining({id: transactionId})]);
    await agentB.post(feb).send({transactionId}).expect(404);
    const miss = path + '/occurrences/2035-02-06/payment';
    await agentA.post(miss).send({transactionId}).expect(409);
    expect((await agentA.post(feb).send({transactionId}).expect(200)).body.data.id).toBe(transactionId);
    await agentA.post(march).send({transactionId}).expect(409);

    const input = {sourceAccountId: cashId, occurredAt: '2035-03-11T12:00:00Z'};
    const [first, retry] = await Promise.all([
      agentA.post(march).send(input).expect(200),
      agentA.post(march).send(input).expect(200),
    ]);
    expect(first.body.data.id).toBe(retry.body.data.id);
    for (const [month, paymentDate] of [['02','09'],['03','11']]) {
      const { data } = (await agentA.get('/api/dashboard?timeframe=this-month&anchor=2035-'+month+'-15').expect(200)).body;
      expect(data.plannedExpenses.filter((expense: {id:string}) => expense.id === id)).toEqual([]);
      expect(Number(data.cashFlow[0].actualSpending)).toBe(251);
      expect(new Date(data.recentTransactions[0].occurredAt).toISOString().slice(0,10)).toBe('2035-'+month+'-'+paymentDate);
    }

    await agentA.delete('/api/transactions/' + first.body.data.id).expect(204);
    const { data } = (await agentA.get('/api/dashboard?timeframe=this-month&anchor=2035-03-15').expect(200)).body;
    expect(data.plannedExpenses.filter((expense: {id:string}) => expense.id === id))
      .toEqual([expect.objectContaining({id, dueOn:'2035-03-05'})]);
  });

  it('reports the income portion once and links a merchant refund manually',async()=>{
    const base={currency:'EUR',occurredAt:'2042-06-03T12:00:00Z'};
    const create=async(input:object)=>(await agentA.post('/api/transactions').send({...base,...input}).expect(201)).body.data.id;
    const expenseId=await create({kind:'expense',amount:'40',sourceAccountId:cashId});
    await create({kind:'reimbursement',amount:'30',destinationAccountId:cashId,reimbursementAllocations:[{expenseId,amount:'10'}],remainderIsIncome:true});
    const credit=await create({kind:'income',amount:'12',destinationAccountId:cashId});
    await agentA.patch('/api/transactions/'+credit+'/refund').send({expenseId}).expect(200);
    const report=(await agentA.get('/api/dashboard?timeframe=monthly&anchor=2042-06-03').expect(200)).body.data.cashFlow[0];
    expect([report.actualIncome,report.actualSpending,report.ordinaryNetCashFlow].map(Number)).toEqual([20,18,2]);
    expect((await agentA.get('/api/transactions?kind=income&from=2042-06-01T00:00:00Z').expect(200)).body.data.some((r:any)=>r.remainderIsIncome)).toBe(true);
    await agentA.patch('/api/transactions/'+credit+'/refund').send({expenseId:null}).expect(200);
  });

  it('settles income and transfers and restores the next date on reversal',async()=>{
    for (const kind of ['income','transfer']) {
      const rule={name:'Schedule '+kind,kind,currency:'EUR',amount:'11',destinationAccountId:cashId,
        sourceAccountId:kind==='transfer'?bankId:null,intervalCount:1,intervalUnit:'month',startsOn:'2043-01-31',nextDueOn:'2043-01-31'};
      await agentA.post('/api/recurring-rules').send({...rule,endsOn:'2043-01-30'}).expect(400);
      const id=(await agentA.post('/api/recurring-rules').send(rule).expect(201)).body.data.id;
      const next=async()=>(await agentA.get('/api/recurring-rules').expect(200)).body.data.find((r:any)=>r.id===id).nextUnpaidOn;
      const paid=await agentA.post('/api/recurring-rules/'+id+'/occurrences/2043-01-31/payment')
        .send({sourceAccountId:rule.sourceAccountId??cashId,occurredAt:'2043-01-30T12:00:00Z'}).expect(200);
      expect(await next()).toBe('2043-02-28');
      await agentA.patch('/api/transactions/'+paid.body.data.id).send({amount:'12'}).expect(409);
      await agentA.delete('/api/transactions/'+paid.body.data.id).expect(204);
      expect(await next()).toBe('2043-01-31');
    }
  });

  it('clamps short months, preserves cents and includes ordinary income once', async () => {
    const receipt = { kind: 'income', destinationAccountId: bankId, amount: '100.00',
      currency: 'EUR', occurredAt: '2033-01-31T12:00:00Z' };
    await agentA.post('/api/transactions').send({...receipt, incomeMonths: 3}).expect(201);
    await agentA.post('/api/transactions').send({...receipt, amount: '10'}).expect(201);
    for (const [anchor, expected] of [['2033-01-31',43.33],['2033-02-28',33.34],['2033-03-31',33.33]]) {
      const result = await agentA.get('/api/dashboard?timeframe=daily&anchor='+anchor).expect(200);
      expect(Number(result.body.data.allocatedIncome[0].amount)).toBe(expected);
    }
  });
});
