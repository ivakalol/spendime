import type { Express } from 'express';
import type pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/server/app.js';
import { loadConfig } from '../src/server/config.js';
import { assertSafeRuntimeRole, createPool } from '../src/server/db/pool.js';
import { withUserTransaction } from '../src/server/db/transactions.js';
import type { BankTransaction, BankingProvider } from '../src/server/domains/banking/provider.js';
import { bankFetchFrom, rescheduleSandboxMockConnections, syncConnection, syncDueConnections } from '../src/server/domains/banking/sync.js';
import { BankingSecrets } from '../src/server/domains/banking/secrets.js';
import { BankingProviderError } from '../src/server/domains/banking/provider.js';

const today=new Date().toISOString().slice(0,10);
const tx=(reference:string,direction:'debit'|'credit',amount:string,currency:string,merchant:string,status='BOOK'):BankTransaction=>({
  entryReference:reference,direction,amount,currency,merchant,status,occurredOn:today,
  description:reference.startsWith('refund')?`Refund ${merchant}`:merchant,counterpartyHash:null,
});
class MockBank implements BankingProvider {
  readonly id='enable_banking'; readonly environment='sandbox' as const;
  entries=new Map<string,BankTransaction[]>();
  pages=new Map<string,BankTransaction[][]>();
  requests:{id:string;options:{from?:string;next?:string;initial:boolean}}[]=[];
  expired=false; outage=false;
  outageAccounts=new Set<string>();
  rateLimited=false; retryAfterSeconds=0;
  async institutions(country:string){return ['Mock ASPSP','Second Test Bank'].map(name=>({name,country,beta:false,maximumConsentValiditySeconds:86400}));}
  async begin(input:{state:string}){return {url:`https://auth.enablebanking.com/test?state=${input.state}`};}
  async complete(code:string){if(code==='FAIL')throw new BankingProviderError('provider_unavailable');return {sessionId:`session-${code}`,expiresAt:new Date(Date.now()+86400_000).toISOString(),accounts:[
    {providerAccountId:`${code}-eur`,identificationHash:`${code}-eur-hash`,name:'EUR bank',currency:'EUR'},
    {providerAccountId:`${code}-bgn`,identificationHash:`${code}-bgn-hash`,name:'BGN bank',currency:'BGN'},
  ]};}
  async sessionStatus(){return this.expired?'expired' as const:'active' as const;}
  async balance(id:string){return {amount:id.endsWith('eur')?'0.00':'100.00',currency:id.endsWith('eur')?'EUR':'BGN',asOf:null};}
  async transactions(id:string,options:{from?:string;next?:string;initial:boolean}={initial:true}){this.requests.push({id,options});if(this.rateLimited)throw new BankingProviderError('ASPSP_RATE_LIMIT_EXCEEDED',this.retryAfterSeconds,429);if(this.outage||this.outageAccounts.has(id))throw new Error('mock outage');
    const pages=this.pages.get(id);if(!pages)return {transactions:this.entries.get(id)??[],next:null};
    const index=options.next?Number(options.next):0;
    return {transactions:pages[index]??[],next:index+1<pages.length?String(index+1):null};}
  async disconnect(){return;}
}

describe('banking sandbox lifecycle and financial integrity',()=>{
  let pool:pg.Pool; let app:Express; let bank:MockBank; let a:ReturnType<typeof request.agent>; let b:ReturnType<typeof request.agent>;
  let userA:string; let userB:string; let connectionId:string; let secondId:string; let eurLink:string; let bgnLink:string; let eurAccount:string;
  let secrets:BankingSecrets; let config:ReturnType<typeof loadConfig>; let cookieA:string;
  const origin='http://localhost:3000';
  beforeAll(async()=>{
    const key=Buffer.alloc(32,7).toString('base64');
    config=loadConfig({...process.env,NODE_ENV:'test',COOKIE_SECURE:'never',AUTH_RATE_LIMIT_MAX:'100',
      APP_ORIGIN:origin,BANKING_REDIRECT_URI:`${origin}/api/banking/callback`,BANKING_ENCRYPTION_KEY_B64:key,
      BANKING_SANDBOX_SYNC_INTERVAL_MINUTES:'5'});
    secrets=new BankingSecrets(key);
    pool=createPool(config.databaseUrl,3);await assertSafeRuntimeRole(pool);
    bank=new MockBank();app=createApp(pool,config,bank);a=request.agent(app);b=request.agent(app);
    const suffix=`${Date.now()}-${crypto.randomUUID()}`;
    userA=(await a.post('/api/auth/register').send({email:`bank-a-${suffix}@example.test`,password:'Correct-Horse-47!',displayName:'Bank A'}).expect(201)).body.data.user.id;
    userB=(await b.post('/api/auth/register').send({email:`bank-b-${suffix}@example.test`,password:'Correct-Horse-47!',displayName:'Bank B'}).expect(201)).body.data.user.id;
    app=createApp(pool,{...config,bankingOwnerUserId:userA},bank);
    a=request.agent(app);b=request.agent(app);
    const loginA=await a.post('/api/auth/login').send({email:`bank-a-${suffix}@example.test`,password:'Correct-Horse-47!'}).expect(200);
    cookieA=String(loginA.headers['set-cookie']?.[0] ?? '').split(';')[0]!;
    expect(cookieA).toContain('spendime_session=');
    await b.post('/api/auth/login').send({email:`bank-b-${suffix}@example.test`,password:'Correct-Horse-47!'}).expect(200);
  });
  afterAll(async()=>{if(pool){
    if(userA) await withUserTransaction(pool,userA,client=>client.query('DELETE FROM asset_contributions WHERE user_id=$1',[userA]));
    await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])',[[userA,userB].filter(Boolean)]);await pool.end();}});

  it('restricts every banking route to the configured authenticated owner',async()=>{
    expect((await a.get('/api/auth/me').expect(200)).body.data.user).toMatchObject({bankingAccess:true,bankingEnabled:true});
    expect((await b.get('/api/auth/me').expect(200)).body.data.user).toMatchObject({bankingAccess:false,bankingEnabled:false});
    const id=crypto.randomUUID();
    const routes:[string,string][]=[
      ['GET','/ai'],['PUT','/ai'],['GET','/rules'],['POST','/rules'],['DELETE',`/rules/${id}`],
      ['GET','/institutions?country=BG'],['GET','/connections'],['POST','/connections'],
      ['POST',`/connections/${id}/renew`],['GET',`/callback?state=${id}&code=CODE`],
      ['POST',`/links/${id}/link`],['POST',`/connections/${id}/sync`],
      ['GET','/review'],['GET',`/review/${id}/candidates`],['GET','/transfers/candidates'],
      ['POST',`/review/${id}/post`],['POST',`/review/${id}/match`],['POST',`/review/${id}/keep`],
      ['POST',`/links/${id}/complete-initial-review`],['POST',`/links/${id}/reconcile`],
      ['POST','/transfers/pair'],['POST',`/transactions/${id}/remember-category`],
      ['POST',`/connections/${id}/disconnect`],['DELETE',`/connections/${id}/data`],
    ];
    for(const [method,path] of routes){
      const url=`/api/banking${path}`;
      const denied=await b[method.toLowerCase() as 'get'](url).set('Origin',origin).set('X-Banking-Owner-User-ID',userA)
        .query({ownerUserId:userA}).send({ownerUserId:userA,userId:userA,connectionId:id}).expect(403);
      expect(denied.body.error.code).toBe('banking_forbidden');
      await request(app)[method.toLowerCase() as 'get'](url).set('Origin',origin).expect(401);
    }
    await b.get('/api/accounts').expect(200);
    await b.get('/api/transactions').expect(200);
    const {bankingOwnerUserId: _owner, ...missingOwnerConfig}=config;
    const absent=createApp(pool,missingOwnerConfig,bank);
    await request(absent).get('/api/banking/connections').set('Cookie',cookieA).expect(403);
    const invalid=loadConfig({...process.env,NODE_ENV:'test',BANKING_OWNER_USER_ID:'not-a-uuid',BANKING_ENCRYPTION_KEY_B64:config.bankingEncryptionKeyB64});
    await request(createApp(pool,invalid,bank)).get('/api/banking/connections').set('Cookie',cookieA).expect(403);
    const disabled=createApp(pool,{...config,nodeEnv:'production',bankingProductionEnabled:false,bankingOwnerUserId:userA},bank);
    expect((await request(disabled).get('/api/auth/me').set('Cookie',cookieA).expect(200)).body.data.user)
      .toMatchObject({bankingAccess:true,bankingEnabled:false});
    await request(disabled).get('/api/banking/connections').set('Cookie',cookieA).expect(503);
  });

  it('does not schedule another user’s pre-existing bank connection',async()=>{
    const foreign=await withUserTransaction(pool,userB,async client=>(await client.query<{id:string}>(`INSERT INTO bank_connections
      (user_id,provider,environment,institution_name,institution_country,provider_session_id,status,last_synced_at,next_sync_at)
      VALUES($1,'enable_banking','sandbox','Mock ASPSP','BG',$2,'active',now()-interval '1 hour',now()-interval '1 minute') RETURNING id`,
      [userB,secrets.encrypt('foreign-session')])).rows[0]!.id);
    expect(await rescheduleSandboxMockConnections(pool,bank,5,userA)).toBe(0);
    await syncDueConnections(pool,bank,secrets,5,userA);
    const row=await withUserTransaction(pool,userB,async client=>(await client.query(`SELECT last_synced_at,next_sync_at FROM bank_connections WHERE id=$1`,[foreign])).rows[0]);
    expect(new Date(row.last_synced_at).getTime()).toBeLessThan(Date.now());
    expect(new Date(row.next_sync_at).getTime()).toBeLessThan(Date.now());
    await withUserTransaction(pool,userB,async client=>{await client.query('DELETE FROM bank_connections WHERE id=$1',[foreign]);});
  });

  it('rejects callback state from another user and failed authorization',async()=>{
    const start=await a.post('/api/banking/connections').set('Origin',origin).send({country:'BG',name:'Mock ASPSP'}).expect(201);
    connectionId=start.body.data.connectionId;
    const state=new URL(start.body.data.authorizationUrl).searchParams.get('state')!;
    await b.get(`/api/banking/callback?state=${state}&code=A`).expect(403);
    await a.get('/api/banking/callback?state=00000000-0000-4000-8000-000000000000&code=A').expect(400);
    await a.get(`/api/banking/callback?state=${state}&error=denied`).expect(303);
    const renewed=await a.post(`/api/banking/connections/${connectionId}/renew`).set('Origin',origin).expect(200);
    const renewedState=new URL(renewed.body.data.authorizationUrl).searchParams.get('state')!;
    await a.get(`/api/banking/callback?state=${renewedState}&code=A`).expect(303);
    await a.get(`/api/banking/callback?state=${renewedState}&code=A`).expect(400);
  });

  it('links multiple accounts, imports history, and isolates users',async()=>{
    const list=await a.get('/api/banking/connections').expect(200);
    const links=list.body.data[0].accounts;
    eurLink=links.find((x:any)=>x.currency==='EUR').id;
    bgnLink=links.find((x:any)=>x.currency==='BGN').id;
    await b.post(`/api/banking/links/${eurLink}/link`).set('Origin',origin).send({accountId:null}).expect(403);
    eurAccount=(await a.post(`/api/banking/links/${eurLink}/link`).set('Origin',origin).send({accountId:null}).expect(200)).body.data.accountId;
    await a.post(`/api/banking/links/${bgnLink}/link`).set('Origin',origin).send({accountId:null}).expect(200);
    const ordinaryAccount=(await b.post('/api/accounts').send({name:'Ordinary user cash',kind:'cash',currency:'EUR',openingBalance:'12.00'}).expect(201)).body.data.id;
    expect((await b.get('/api/accounts').expect(200)).body.data.map((item:any)=>item.id)).not.toContain(eurAccount);
    expect((await a.get('/api/accounts').expect(200)).body.data.map((item:any)=>item.id)).not.toContain(ordinaryAccount);
    await b.get(`/api/accounts/${eurAccount}`).expect(404);
    bank.entries.set('A-eur',[tx('expense-1','debit','20.000000','EUR','Shop'),tx('pending-1','debit','7.00','EUR','Taxi','PDNG'),tx('refund-1','credit','5.00','EUR','Shop'),tx('zero-verification','debit','0.00','EUR','Card verification','PDNG')]);
    bank.entries.set('A-bgn',[tx('expense-bgn','debit','10.00','BGN','Market')]);
    const firstSync=await a.post(`/api/banking/connections/${connectionId}/sync`).set('Origin',origin).expect(200);
    expect(firstSync.body.data).toMatchObject({fetched:5,booked:3,pending:2,newBankTransactions:4,created:4,merged:0});
    const count=await withUserTransaction(pool,userA,async(client)=>(await client.query(`SELECT count(*)::integer AS n FROM bank_transactions WHERE ledger_transaction_id IS NOT NULL AND match_status='posted'`)).rows[0].n);
    expect(count).toBe(4);
    const syncedConnection=(await a.get('/api/banking/connections').expect(200)).body.data.find((item:any)=>item.id===connectionId);
    expect(syncedConnection.canSync).toBe(false);
    const zeroCount=await withUserTransaction(pool,userA,async client=>(await client.query(`SELECT count(*)::integer AS n FROM bank_transactions WHERE entry_reference='zero-verification'`)).rows[0].n);
    expect(zeroCount).toBe(0);
    const pendingAtDiscovery=await withUserTransaction(pool,userA,async client=>(await client.query(`SELECT status,match_status,ledger_transaction_id FROM bank_transactions WHERE entry_reference='pending-1'`)).rows[0]);
    expect(pendingAtDiscovery).toMatchObject({status:'PDNG',match_status:'posted',ledger_transaction_id:expect.any(String)});
    const dashboard=await a.get(`/api/dashboard?timeframe=daily&anchor=${today}`).expect(200);
    expect(Number(dashboard.body.data.cashFlow.find((x:any)=>x.currency==='EUR')?.actualSpending)).toBe(22);
    expect(Number(dashboard.body.data.cashFlow.find((x:any)=>x.currency==='EUR')?.actualIncome)).toBe(0);
    expect(Number(dashboard.body.data.cashFlow.find((x:any)=>x.currency==='BGN')?.actualSpending)).toBe(10);
    expect(Number((await a.get(`/api/accounts/${eurAccount}`).expect(200)).body.data.currentBalance)).toBe(-22);
    await b.get('/api/banking/connections').expect(403);
  });

  it('rejects duplicate bank accounts and unsafe live-balance calibration',async()=>{
    await a.post(`/api/banking/links/${eurLink}/reconcile`).set('Origin',origin).expect(409)
      .expect(({body})=>expect(body.error.code).toBe('balance_review_required'));
    const start=await a.post('/api/banking/connections').set('Origin',origin).send({country:'BG',name:'Mock ASPSP'}).expect(201);
    const state=new URL(start.body.data.authorizationUrl).searchParams.get('state')!;
    await a.get(`/api/banking/callback?state=${state}&code=A`).expect(409)
      .expect(({body})=>expect(body.error.code).toBe('bank_account_already_connected'));
    const failed = (await a.get('/api/banking/connections').expect(200)).body.data
      .find((item:any)=>item.id===start.body.data.connectionId);
    expect(failed).toMatchObject({status:'error',errorCode:'bank_account_already_connected'});
    await a.get(`/api/banking/callback?state=${state}&code=A`).expect(400);
    await withUserTransaction(pool,userA,client=>client.query('DELETE FROM bank_connections WHERE id=$1',[start.body.data.connectionId]));
    const renewed=await a.post(`/api/banking/connections/${connectionId}/renew`).set('Origin',origin).expect(200);
    const renewedState=new URL(renewed.body.data.authorizationUrl).searchParams.get('state')!;
    const responses=await Promise.all([a.get(`/api/banking/callback?state=${renewedState}&code=A`),a.get(`/api/banking/callback?state=${renewedState}&code=A`)]);
    expect(responses.map(r=>r.status).sort()).toEqual([303,400]);
    expect((await a.get(`/api/accounts/${eurAccount}`)).body.data.currentBalance).toBe('-22.0000');
    await a.post(`/api/banking/connections/${connectionId}/sync`).set('Origin',origin).expect(200);
  });

  it('records exchange failures without allowing authorization replay',async()=>{
    const start=await a.post('/api/banking/connections').set('Origin',origin).send({country:'BG',name:'Mock ASPSP'}).expect(201);
    const state=new URL(start.body.data.authorizationUrl).searchParams.get('state')!;
    await a.get(`/api/banking/callback?state=${state}&code=FAIL`).expect(502);
    const failed=(await a.get('/api/banking/connections').expect(200)).body.data.find((item:any)=>item.id===start.body.data.connectionId);
    expect(failed).toMatchObject({status:'error',errorCode:'authorization_exchange_failed'});
    await a.get(`/api/banking/callback?state=${state}&code=FAIL`).expect(400);
    await withUserTransaction(pool,userA,client=>client.query('DELETE FROM bank_connections WHERE id=$1',[start.body.data.connectionId]));
  });

  it('schedules only sandbox Mock ASPSP at five minutes and serializes manual syncs',async()=>{
    const schedule=await withUserTransaction(pool,userA,async client=>(await client.query(`SELECT last_synced_at,next_sync_at FROM bank_connections WHERE id=$1`,[connectionId])).rows[0]);
    expect(new Date(schedule.next_sync_at).getTime()-new Date(schedule.last_synced_at).getTime()).toBe(5*60_000);
    await withUserTransaction(pool,userA,async client=>{await client.query(`UPDATE bank_connections SET next_sync_at=last_synced_at+interval '6 hours' WHERE id=$1`,[connectionId]);});
    expect(await rescheduleSandboxMockConnections(pool,bank,5,userA)).toBe(1);
    const shortened=await withUserTransaction(pool,userA,async client=>(await client.query(`SELECT last_synced_at,next_sync_at FROM bank_connections WHERE id=$1`,[connectionId])).rows[0]);
    expect(new Date(shortened.next_sync_at).getTime()-new Date(shortened.last_synced_at).getTime()).toBe(5*60_000);
    await withUserTransaction(pool,userA,async client=>{await client.query(`UPDATE bank_connections SET next_sync_at=now()-interval '1 second' WHERE id=$1`,[connectionId]);});
    const held=await pool.connect();
    try {
      expect((await held.query(`SELECT pg_try_advisory_lock(hashtextextended($1::text,0)) AS locked`,[connectionId])).rows[0].locked).toBe(true);
      await a.post(`/api/banking/connections/${connectionId}/sync`).set('Origin',origin).expect(409)
        .expect(({body})=>expect(body.error.code).toBe('sync_in_progress'));
    } finally {
      await held.query(`SELECT pg_advisory_unlock(hashtextextended($1::text,0))`,[connectionId]);
      held.release();
    }
    await a.post(`/api/banking/connections/${connectionId}/sync`).set('Origin',origin).expect(200);
  });

  it('corrects both ledger directions in place and preserves the bank link on resync', async () => {
    const bankRow = () => withUserTransaction(pool, userA, async client => (await client.query(
      "SELECT direction, ledger_transaction_id FROM bank_transactions WHERE entry_reference='pending-1'",
    )).rows);
    const [original] = await bankRow();
    const path = '/api/transactions/' + original.ledger_transaction_id;
    const balance = async () => Number((await a.get('/api/accounts/' + eurAccount).expect(200)).body.data.currentBalance);
    const before = await balance();
    await b.patch(path + '/bank-direction').send({direction:'credit'}).expect(409);
    await a.patch(path + '/bank-direction').send({direction:'credit'}).expect(200);
    await a.patch(path + '/bank-direction').send({direction:'credit'}).expect(200);
    expect(await balance()).toBe(before + 14);
    await syncConnection(pool,bank,secrets,userA,connectionId,true);
    expect(await bankRow()).toEqual([original]);
    expect((await a.get(path).expect(200)).body.data).toMatchObject({
      kind:'income', sourceAccountId:null, destinationAccountId:eurAccount, bankSynced:true,
    });
    await a.patch(path + '/bank-direction').send({direction:'debit'}).expect(200);
    expect(await balance()).toBe(before);
    expect((await a.get(path).expect(200)).body.data).toMatchObject({
      kind:'expense', sourceAccountId:eurAccount, destinationAccountId:null, bankSynced:true,
    });
  });

  it('incrementally books pending entries once and preserves a corrected category',async()=>{
    const pendingBefore=await withUserTransaction(pool,userA,async(client)=>(await client.query(`SELECT id,ledger_transaction_id FROM bank_transactions WHERE entry_reference='pending-1'`)).rows[0]);
    bank.entries.set('A-eur',[tx('expense-1','debit','20.00','EUR','Shop'),tx('pending-1','debit','7.00','EUR','Taxi'),tx('refund-1','credit','5.00','EUR','Shop')]);
    await syncConnection(pool,bank,secrets,userA,connectionId,true);
    await syncConnection(pool,bank,secrets,userA,connectionId,true);
    const posted=await withUserTransaction(pool,userA,async(client)=>(await client.query(`SELECT count(*)::integer AS n FROM bank_transactions WHERE entry_reference='pending-1' AND match_status='posted'`)).rows[0].n);
    expect(posted).toBe(1);
    const txId=await withUserTransaction(pool,userA,async(client)=>(await client.query(`SELECT ledger_transaction_id AS id FROM bank_transactions WHERE entry_reference='pending-1'`)).rows[0].id);
    expect(txId).toBe(pendingBefore.ledger_transaction_id);
    expect((await a.get(`/api/transactions/${txId}`).expect(200)).body.data.categoryId).toBeNull();
    const categories=(await a.get('/api/categories').expect(200)).body.data;
    const categoryId=categories.find((x:any)=>x.name==='Food').id;
    await a.patch(`/api/transactions/${txId}`).send({categoryId,description:'Corrected taxi note'}).expect(200);
    await syncConnection(pool,bank,secrets,userA,connectionId,true);
    const corrected=await a.get(`/api/transactions/${txId}`).expect(200);
    expect(corrected.body.data).toMatchObject({categoryId,categoryLocked:true,description:'Corrected taxi note'});
    const cash = (await a.post('/api/accounts').send({ name: 'Withdrawal cash', kind: 'cash', currency: 'EUR', openingBalance: '0.00' }).expect(201)).body.data.id;
    const source = corrected.body.data.sourceAccountId;
    const sourceBalance = (await a.get(`/api/accounts/${source}`).expect(200)).body.data.currentBalance;
    await a.patch(`/api/transactions/${txId}`).send({ kind: 'transfer', method: 'standard', destinationAccountId: cash, categoryId: null }).expect(200)
      .expect(({body})=>expect(body.data).toMatchObject({ kind: 'transfer', sourceAccountId: source, destinationAccountId: cash, bankSynced: true }));
    await syncConnection(pool,bank,secrets,userA,connectionId,true);
    const transfer = (await a.get(`/api/transactions/${txId}`).expect(200)).body.data;
    expect(transfer).toMatchObject({ kind: 'transfer', destinationAccountId: cash, amount: '7.0000', bankSynced: true });
    expect((await a.get(`/api/accounts/${source}`).expect(200)).body.data.currentBalance).toBe(sourceBalance);
    expect((await a.get(`/api/accounts/${cash}`).expect(200)).body.data.currentBalance).toBe('7.0000');
    const expenses = (await a.get(`/api/transactions?kind=expense&accountId=${source}&limit=100`).expect(200)).body.data;
    expect(expenses.some((item:any)=>item.id===txId)).toBe(false);
  });

  it('keeps a second connected institution separate for the same user',async()=>{
    const start=await a.post('/api/banking/connections').set('Origin',origin).send({country:'BG',name:'Second Test Bank'}).expect(201);
    secondId=start.body.data.connectionId;
    const state=new URL(start.body.data.authorizationUrl).searchParams.get('state')!;
    await a.get(`/api/banking/callback?state=${state}&code=SECOND`).expect(303);
    const list=(await a.get('/api/banking/connections').expect(200)).body.data;
    expect(list).toHaveLength(2);
    expect(new Set(list.map((x:any)=>x.institutionName)).size).toBe(2);
    await b.get('/api/banking/connections').expect(403);
  });

  it('pairs different currency legs without counting them as spending or income',async()=>{
    bank.entries.set('A-eur',[...(bank.entries.get('A-eur')??[]),tx('fx-out','debit','30.00','EUR','Own transfer')]);
    bank.entries.set('A-bgn',[...(bank.entries.get('A-bgn')??[]),tx('fx-in','credit','60.00','BGN','Own transfer')]);
    await syncConnection(pool,bank,secrets,userA,connectionId,true);
    const [debitId,creditId]=await withUserTransaction(pool,userA,async(client)=>{
      const rows=(await client.query(`SELECT id,entry_reference FROM bank_transactions WHERE entry_reference IN ('fx-out','fx-in')`)).rows;
      return [rows.find(x=>x.entry_reference==='fx-out').id,rows.find(x=>x.entry_reference==='fx-in').id];
    });
    const balancesBefore=new Map((await a.get('/api/accounts').expect(200)).body.data.map((item:any)=>[item.id,item.currentBalance]));
    await a.post('/api/banking/transfers/pair').set('Origin',origin).send({debitId,creditId}).expect(200)
      .expect(({body})=>expect(body.data.crossCurrency).toBe(true));
    const balancesAfter=new Map((await a.get('/api/accounts').expect(200)).body.data.map((item:any)=>[item.id,item.currentBalance]));
    expect(balancesAfter).toEqual(balancesBefore);
    const linkedLegs=await withUserTransaction(pool,userA,async client=>(await client.query(`SELECT bt.entry_reference,bt.amount,bt.currency,t.kind
      FROM bank_transactions bt JOIN transactions t ON t.id=bt.ledger_transaction_id WHERE bt.id IN ($1,$2)`,[debitId,creditId])).rows);
    expect(linkedLegs).toEqual(expect.arrayContaining([
      expect.objectContaining({entry_reference:'fx-out',amount:'30.0000',currency:'EUR',kind:'adjustment'}),
      expect.objectContaining({entry_reference:'fx-in',amount:'60.0000',currency:'BGN',kind:'adjustment'}),
    ]));
    const dashboard=await a.get(`/api/dashboard?timeframe=daily&anchor=${today}`).expect(200);
    // The earlier 7 EUR taxi entry was converted to a transfer to cash.
    expect(Number(dashboard.body.data.cashFlow.find((x:any)=>x.currency==='EUR')?.actualSpending)).toBe(15);
    expect(Number(dashboard.body.data.cashFlow.find((x:any)=>x.currency==='BGN')?.actualIncome)).toBe(0);
  });

  it('pairs equal-currency bank legs as one transfer without changing balances',async()=>{
    const secondLink=(await a.get('/api/banking/connections').expect(200)).body.data.find((item:any)=>item.id===secondId).accounts.find((item:any)=>item.currency==='EUR').id;
    await a.post(`/api/banking/links/${secondLink}/link`).set('Origin',origin).send({accountId:null}).expect(200);
    bank.entries.set('A-eur',[...(bank.entries.get('A-eur')??[]),tx('same-out','debit','4.00','EUR','Own transfer')]);
    bank.entries.set('SECOND-eur',[tx('same-in','credit','4.00','EUR','Own transfer')]);
    await syncConnection(pool,bank,secrets,userA,connectionId,true);
    await syncConnection(pool,bank,secrets,userA,secondId,true);
    const legs=await withUserTransaction(pool,userA,async client=>(await client.query(`SELECT id,entry_reference FROM bank_transactions WHERE entry_reference IN ('same-out','same-in')`)).rows);
    const debitId=legs.find(item=>item.entry_reference==='same-out').id;
    const creditId=legs.find(item=>item.entry_reference==='same-in').id;
    const before=new Map((await a.get('/api/accounts').expect(200)).body.data.map((item:any)=>[item.id,item.currentBalance]));
    await a.post('/api/banking/transfers/pair').set('Origin',origin).send({debitId,creditId}).expect(200).expect(({body})=>expect(body.data.crossCurrency).toBe(false));
    const after=new Map((await a.get('/api/accounts').expect(200)).body.data.map((item:any)=>[item.id,item.currentBalance]));
    expect(after).toEqual(before);
    const pair=await withUserTransaction(pool,userA,async client=>(await client.query(`SELECT debit.ledger_transaction_id AS debit,credit.ledger_transaction_id AS credit,t.kind,t.amount,t.currency
      FROM bank_transactions debit JOIN bank_transactions credit ON credit.id=$2 JOIN transactions t ON t.id=debit.ledger_transaction_id WHERE debit.id=$1`,[debitId,creditId])).rows[0]);
    expect(pair).toMatchObject({credit:pair.debit,kind:'transfer',amount:'4.0000',currency:'EUR'});
  });

  it('defers on rate limits, survives outages, and reverses cancelled bank entries',async()=>{
    bank.rateLimited=true;bank.retryAfterSeconds=8*3600;
    await withUserTransaction(pool,userA,client=>client.query(`UPDATE bank_connections SET next_sync_at=now()-interval '1 minute' WHERE id=$1`,[connectionId]));
    await a.post(`/api/banking/connections/${connectionId}/sync`).set('Origin',origin).expect(429)
      .expect(({body})=>expect(body.error.code).toBe('bank_rate_limited'));
    await expect(syncConnection(pool,bank,secrets,userA,connectionId,true)).rejects.toMatchObject({code:'ASPSP_RATE_LIMIT_EXCEEDED'});
    const limited=(await a.get('/api/banking/connections').expect(200)).body.data.find((x:any)=>x.id===connectionId);
    expect(limited.errorCode).toBe('rate_limited');
    expect(new Date(limited.nextSyncAt).getTime()-Date.now()).toBeGreaterThan(7*3600_000);
    expect(await rescheduleSandboxMockConnections(pool,bank,5,userA)).toBe(0);
    bank.rateLimited=false;bank.retryAfterSeconds=0;bank.outage=true;
    await expect(syncConnection(pool,bank,secrets,userA,connectionId,true)).rejects.toThrow('mock outage');
    expect((await a.get('/api/banking/connections').expect(200)).body.data.find((x:any)=>x.id===connectionId).errorCode).toBe('sync_failed');
    bank.outage=false;
    bank.entries.set('A-bgn',[tx('expense-bgn','debit','0.00','BGN','Market','CNCL'),tx('fx-in','credit','60.00','BGN','Own transfer')]);
    await syncConnection(pool,bank,secrets,userA,connectionId,true);
    const dashboard=await a.get(`/api/dashboard?timeframe=daily&anchor=${today}`).expect(200);
    expect(Number(dashboard.body.data.cashFlow.find((x:any)=>x.currency==='BGN')?.actualSpending)).toBe(0);
  });

  it('keeps new imports uncategorized even when an old merchant rule exists',async()=>{
    const categoryId=(await a.get('/api/categories').expect(200)).body.data.find((x:any)=>x.name==='Food').id;
    const ruleId=(await a.post('/api/banking/rules').set('Origin',origin).send({merchant:'Market',direction:'debit',categoryId}).expect(201)).body.data.id;
    await b.delete(`/api/banking/rules/${ruleId}`).set('Origin',origin).expect(403);
    bank.entries.set('A-bgn',[...(bank.entries.get('A-bgn')??[]),tx('rule-new','debit','2.00','BGN','Market')]);
    await syncConnection(pool,bank,secrets,userA,connectionId,true);
    const category=await withUserTransaction(pool,userA,async(client)=>(await client.query(`SELECT t.category_id AS id
      FROM bank_transactions bt JOIN transactions t ON t.id=bt.ledger_transaction_id
      WHERE bt.entry_reference='rule-new'`)).rows[0]?.id);
    expect(category).toBeNull();
    await a.delete(`/api/banking/rules/${ruleId}`).set('Origin',origin).expect(204);
  });

  it('requires historical reconciliation on an existing account, then posts newly seen payments',async()=>{
    const manualAccount=(await a.post('/api/accounts').send({name:'Manual history',kind:'checking',currency:'EUR',openingBalance:'100.00'}).expect(201)).body.data.id;
    const manual=(await a.post('/api/transactions').send({kind:'expense',sourceAccountId:manualAccount,amount:'10.00',currency:'EUR',occurredAt:`${today}T12:00:00.000Z`,description:'Historical grocery'}).expect(201)).body.data.id;
    const start=await a.post('/api/banking/connections').set('Origin',origin).send({country:'BG',name:'Mock ASPSP'}).expect(201);
    const state=new URL(start.body.data.authorizationUrl).searchParams.get('state')!;
    await a.get(`/api/banking/callback?state=${state}&code=HIST`).expect(303);
    const historyConnection=start.body.data.connectionId;
    const historyLink=(await a.get('/api/banking/connections').expect(200)).body.data.find((x:any)=>x.id===historyConnection).accounts.find((x:any)=>x.currency==='EUR').id;
    bank.entries.set('HIST-eur',[tx('manual-existing','debit','10.00','EUR','Grocery'),tx('historical-unmatched','credit','4.00','EUR','Employer')]);
    await a.post(`/api/banking/links/${historyLink}/link`).set('Origin',origin).send({accountId:manualAccount}).expect(200);
    await syncConnection(pool,bank,secrets,userA,historyConnection,true);
    let review=(await a.get('/api/banking/review').expect(200)).body.data.filter((x:any)=>x.bankAccountLinkId===historyLink);
    expect(review).toHaveLength(2);
    expect((await a.get('/api/banking/connections').expect(200)).body.data.find((x:any)=>x.id===historyConnection).accounts.find((x:any)=>x.id===historyLink).reviewCount).toBe(2);
    expect((await a.get('/api/transactions?limit=100').expect(200)).body.data.find((x:any)=>x.id===manual)).toBeTruthy();
    await b.post(`/api/banking/links/${historyLink}/complete-initial-review`).set('Origin',origin).expect(403);
    await a.post(`/api/banking/links/${historyLink}/complete-initial-review`).set('Origin',origin).expect(409);
    const manualBankId=await withUserTransaction(pool,userA,async client=>(await client.query(`SELECT id FROM bank_transactions WHERE entry_reference='manual-existing'`)).rows[0].id);
    await a.post(`/api/banking/review/${manualBankId}/match`).set('Origin',origin).send({transactionId:manual}).expect(200);
    const unmatched=review.find((x:any)=>x.description==='Employer');
    await a.post(`/api/banking/review/${unmatched.id}/post`).set('Origin',origin).expect(200);
    await a.post(`/api/banking/links/${historyLink}/complete-initial-review`).set('Origin',origin).expect(200);
    await withUserTransaction(pool,userA,async client=>{await client.query(`UPDATE users SET timezone='Pacific/Kiritimati' WHERE id=$1`,[userA]);});
    const afterDate=new Date(Date.now()+2*86400_000).toISOString().slice(0,10);
    const futureManual=(await a.post('/api/transactions').send({kind:'expense',sourceAccountId:manualAccount,amount:'8.00',currency:'EUR',occurredAt:new Date(`${afterDate}T12:00:00+14:00`).toISOString(),description:'Manually entered future purchase'}).expect(201)).body.data.id;
    bank.entries.set('HIST-eur',[...(bank.entries.get('HIST-eur')??[]),{...tx('later-booked','debit','6.00','EUR','Coffee'),occurredOn:afterDate},{...tx('possible-duplicate','debit','8.00','EUR','Shop'),occurredOn:afterDate},tx('same-day-late','debit','2.00','EUR','Old invoice'),{...tx('later-pending','credit','3.00','EUR','Employer','PDNG'),occurredOn:afterDate}]);
    await syncConnection(pool,bank,secrets,userA,historyConnection,true);
    await syncConnection(pool,bank,secrets,userA,historyConnection,true);
    const statuses=await withUserTransaction(pool,userA,async client=>(await client.query(`SELECT id,entry_reference,match_status,ledger_transaction_id FROM bank_transactions WHERE bank_account_link_id=$1`,[historyLink])).rows);
    expect(statuses.find(x=>x.entry_reference==='later-booked')?.match_status).toBe('posted');
    expect(statuses.find(x=>x.entry_reference==='possible-duplicate')).toMatchObject({match_status:'matched_manual',ledger_transaction_id:futureManual});
    expect((await a.get(`/api/transactions/${futureManual}`).expect(200)).body.data.voidedAt).toBeNull();
    expect(statuses.find(x=>x.entry_reference==='same-day-late')?.match_status).toBe('posted');
    expect(statuses.find(x=>x.entry_reference==='later-pending')?.match_status).toBe('posted');
    const bookedId=statuses.find(x=>x.entry_reference==='later-booked')?.ledger_transaction_id;
    const booked=(await a.get(`/api/transactions/${bookedId}`).expect(200)).body.data;
    expect(booked).toMatchObject({categoryId:null,bankOccurredOn:afterDate,kind:'expense',amount:'6.0000',currency:'EUR'});
    expect(new Intl.DateTimeFormat('en-CA',{timeZone:'Pacific/Kiritimati',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(booked.occurredAt))).toBe(afterDate);
    const editedDate=new Date(Date.parse(`${afterDate}T00:00:00Z`)+86400_000).toISOString().slice(0,10);
    const editedAt=new Date(`${editedDate}T12:00:00+14:00`).toISOString();
    await a.patch(`/api/transactions/${bookedId}`).send({occurredAt:editedAt,description:'Corrected bank note'}).expect(200);
    bank.entries.set('HIST-eur',(bank.entries.get('HIST-eur')??[]).map(item=>item.entryReference==='later-pending'?{...item,status:'BOOK'}:item));
    await syncConnection(pool,bank,secrets,userA,historyConnection,true);
    expect((await withUserTransaction(pool,userA,async client=>(await client.query(`SELECT count(*)::integer AS count FROM bank_transactions WHERE entry_reference='later-pending' AND match_status='posted'`)).rows[0].count))).toBe(1);
    expect((await a.get(`/api/transactions/${bookedId}`).expect(200)).body.data).toMatchObject({occurredAt:editedAt,bankOccurredOn:null,description:'Corrected bank note'});
    review=(await a.get('/api/banking/review').expect(200)).body.data.filter((x:any)=>x.bankAccountLinkId===historyLink);
    expect(review.map((x:any)=>x.id)).not.toContain(statuses.find(x=>x.entry_reference==='same-day-late')?.id);
    await withUserTransaction(pool,userA,async client=>{await client.query(`UPDATE users SET timezone='UTC' WHERE id=$1`,[userA]);});
    await a.post(`/api/banking/connections/${historyConnection}/disconnect`).set('Origin',origin).expect(204);
    await a.delete(`/api/banking/connections/${historyConnection}/data`).set('Origin',origin).expect(204);
  });

  it('starts from today without changing manual history and keeps old items ignored on later syncs',async()=>{
    await withUserTransaction(pool,userA,client=>client.query(`UPDATE users SET timezone='Pacific/Kiritimati' WHERE id=$1`,[userA]));
    const cutoff=await withUserTransaction(pool,userA,async client=>(await client.query<{today:string}>(
      `SELECT (now() AT TIME ZONE timezone)::date::text AS today FROM users WHERE id=$1`,[userA])).rows[0]!.today);
    const day=(offset:number)=>new Date(Date.parse(`${cutoff}T12:00:00Z`)+offset*86400_000).toISOString().slice(0,10);
    const manualAccount=(await a.post('/api/accounts').send({name:'Keep manual history',kind:'checking',currency:'EUR',openingBalance:'100.00'}).expect(201)).body.data.id;
    const manual=(await a.post('/api/transactions').send({kind:'expense',sourceAccountId:manualAccount,amount:'12.00',currency:'EUR',occurredAt:`${day(-1)}T00:00:00Z`,description:'Already recorded'}).expect(201)).body.data.id;
    const start=await a.post('/api/banking/connections').set('Origin',origin).send({country:'BG',name:'Mock ASPSP'}).expect(201);
    const state=new URL(start.body.data.authorizationUrl).searchParams.get('state');
    await a.get(`/api/banking/callback?state=${state}&code=CUTOFF`).expect(303);
    const id=start.body.data.connectionId;
    const link=(await a.get('/api/banking/connections').expect(200)).body.data.find((x:any)=>x.id===id).accounts.find((x:any)=>x.currency==='EUR').id;
    await a.post(`/api/banking/links/${link}/link`).set('Origin',origin).send({accountId:manualAccount}).expect(200);
    await a.post(`/api/banking/links/${link}/start-from-today`).set('Origin',origin).expect(409);
    const history=Array.from({length:450},(_,i)=>({...tx(`cutoff-${i}`,'debit',i===0?'12.00':'1.00','EUR','History'),occurredOn:i===449?cutoff:day(-1)}));
    bank.entries.set('CUTOFF-eur',history);
    await syncConnection(pool,bank,secrets,userA,id,true);
    const matchedId=await withUserTransaction(pool,userA,async client=>(await client.query(`SELECT id FROM bank_transactions WHERE entry_reference='cutoff-0'`)).rows[0].id);
    await a.post(`/api/banking/review/${matchedId}/match`).set('Origin',origin).send({transactionId:manual}).expect(200);
    const before=(await a.get(`/api/accounts/${manualAccount}`).expect(200)).body.data.currentBalance;
    await b.post(`/api/banking/links/${link}/start-from-today`).set('Origin',origin).expect(403);
    await a.post(`/api/banking/links/${link}/start-from-today`).set('Origin','https://untrusted.example').expect(403);
    await a.post(`/api/banking/links/${crypto.randomUUID()}/start-from-today`).set('Origin',origin).expect(404);
    const result=await a.post(`/api/banking/links/${link}/start-from-today`).set('Origin',origin).expect(200);
    expect(result.body.data).toMatchObject({ignoredCount:449,historyIgnoredBefore:cutoff,automaticPostingEnabled:true});
    await a.post(`/api/banking/links/${link}/start-from-today`).set('Origin',origin).expect(409);
    expect((await a.get(`/api/accounts/${manualAccount}`).expect(200)).body.data.currentBalance).toBe(before);
    expect((await a.get(`/api/transactions/${manual}`).expect(200)).body.data.id).toBe(manual);
    expect((await a.get('/api/banking/review').expect(200)).body.data.filter((x:any)=>x.bankAccountLinkId===link)).toHaveLength(0);
    bank.entries.set('CUTOFF-eur',[...history,
      {...tx('cutoff-late-old','debit','2.00','EUR','Old arrival'),occurredOn:day(-1)},
      {...tx('cutoff-new-today','debit','2.00','EUR','Today'),occurredOn:cutoff},
      {...tx('cutoff-future','credit','5.00','EUR','New income'),occurredOn:day(1)}]);
    await syncConnection(pool,bank,secrets,userA,id,true);
    await syncConnection(pool,bank,secrets,userA,id,true);
    const rows=await withUserTransaction(pool,userA,async client=>(await client.query(
      `SELECT entry_reference,match_status,ledger_transaction_id FROM bank_transactions WHERE bank_account_link_id=$1`,[link])).rows);
    expect(rows.filter(x=>x.match_status==='ignored')).toHaveLength(450);
    expect(rows.find(x=>x.entry_reference==='cutoff-0')).toMatchObject({match_status:'matched_manual',ledger_transaction_id:manual});
    expect(rows.find(x=>x.entry_reference==='cutoff-new-today')).toMatchObject({match_status:'posted',ledger_transaction_id:expect.any(String)});
    expect(rows.find(x=>x.entry_reference==='cutoff-future')?.match_status).toBe('posted');
    expect(Number((await a.get(`/api/accounts/${manualAccount}`).expect(200)).body.data.currentBalance)).toBe(Number(before)+3);
    await a.post(`/api/banking/connections/${id}/disconnect`).set('Origin',origin).expect(204);
    await a.delete(`/api/banking/connections/${id}/data`).set('Origin',origin).expect(204);
    await withUserTransaction(pool,userA,client=>client.query(`UPDATE users SET timezone='UTC' WHERE id=$1`,[userA]));
  }, 60_000); // The 450-row import performs real PostgreSQL round trips.
  it('automatically matches only one safe manual entry and keeps user fields',async()=>{
    const categoryId=(await a.get('/api/categories').expect(200)).body.data.find((x:any)=>x.name==='Food').id;
    const otherAccount=(await a.post('/api/accounts').send({name:'Unrelated account',kind:'checking',currency:'EUR',openingBalance:'0'}).expect(201)).body.data.id;
    const bgnAccount=(await a.get('/api/banking/connections').expect(200)).body.data
      .find((x:any)=>x.id===connectionId).accounts.find((x:any)=>x.currency==='BGN').accountId;
    const day=(offset:number)=>new Date(Date.parse(`${today}T12:00:00Z`)+offset*86400_000).toISOString().slice(0,10);
    const manual=async(amount:string,kind:'expense'|'income',accountId:string,currency='EUR',offset=0)=>
      withUserTransaction(pool,userA,async client=>(await client.query<{id:string}>(`INSERT INTO transactions
        (user_id,kind,source_account_id,destination_account_id,category_id,amount,currency,occurred_at,description,merchant)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,'My own note','My own title') RETURNING id`,
        [userA,kind,kind==='expense'?accountId:null,kind==='income'?accountId:null,kind==='expense'?categoryId:null,amount,currency,`${day(offset)}T12:00:00Z`])).rows[0]!.id);
    const exact=await manual('201','expense',eurAccount);
    await manual('202','expense',eurAccount);await manual('202','expense',eurAccount);
    await manual('203','expense',eurAccount);
    await manual('204','expense',eurAccount,'BGN');
    await manual('205','expense',otherAccount);
    const inside=await manual('206','expense',eurAccount,'EUR',-2);
    await manual('207','expense',eurAccount,'EUR',-3);
    await manual('208','income',eurAccount);
    const amortized=(await a.post('/api/transactions').send({kind:'expense',method:'amortized',sourceAccountId:eurAccount,
      categoryId,amount:'209',currency:'EUR',occurredAt:`${today}T12:00:00Z`,description:'My planned expense',
      merchant:'My planned title',amortizationStart:today,amortizationEnd:day(2)}).expect(201)).body.data.id;
    bank.entries.set('A-eur',[
      tx('auto-exact','debit','201','EUR','Bank title'),
      tx('auto-ambiguous','debit','202','EUR','Bank title'),
      tx('auto-direction','credit','203','EUR','Bank title'),
      tx('auto-currency','debit','204','EUR','Bank title'),
      tx('auto-account','debit','205','EUR','Bank title'),
      tx('auto-inside','debit','206','EUR','Bank title'),
      tx('auto-outside','debit','207','EUR','Bank title'),
      tx('auto-amortized','debit','209','EUR','Bank title'),
      tx('auto-pending','credit','208','EUR','Bank title','PDNG'),
    ]);
    await syncConnection(pool,bank,secrets,userA,connectionId,true);
    await syncConnection(pool,bank,secrets,userA,connectionId,true);
    const rows=await withUserTransaction(pool,userA,async client=>(await client.query(`SELECT entry_reference,match_status,ledger_transaction_id
      FROM bank_transactions WHERE bank_account_link_id=$1 AND entry_reference LIKE 'auto-%'`,[eurLink])).rows);
    const byRef=(ref:string)=>rows.find(x=>x.entry_reference===ref);
    expect(byRef('auto-exact')).toMatchObject({match_status:'matched_manual',ledger_transaction_id:exact});
    expect(byRef('auto-inside')).toMatchObject({match_status:'matched_manual',ledger_transaction_id:inside});
    expect(byRef('auto-amortized')).toMatchObject({match_status:'matched_manual',ledger_transaction_id:amortized});
    expect(byRef('auto-ambiguous')).toMatchObject({match_status:'review',ledger_transaction_id:null});
    for(const ref of ['auto-direction','auto-currency','auto-account','auto-outside'])
      expect(byRef(ref)?.match_status).toBe('posted');
    const preserved=(await a.get(`/api/transactions/${exact}`).expect(200)).body.data;
    expect(preserved).toMatchObject({categoryId,description:'My own note',merchant:'My own title',bankSynced:true});
    expect((await a.get(`/api/transactions/${amortized}`).expect(200)).body.data)
      .toMatchObject({categoryId,method:'amortized',description:'My planned expense',merchant:'My planned title',bankSynced:true});
    const imported=(await a.get(`/api/transactions/${byRef('auto-direction')!.ledger_transaction_id}`).expect(200)).body.data;
    expect(imported).toMatchObject({kind:'income',categoryId:null,bankSynced:true});
    expect(byRef('auto-pending')).toMatchObject({match_status:'matched_manual',ledger_transaction_id:expect.any(String)});
    bank.entries.set('A-eur',[{...tx('auto-pending','credit','208','EUR','Final bank title'),occurredOn:day(1)}]);
    await syncConnection(pool,bank,secrets,userA,connectionId,true);
    await syncConnection(pool,bank,secrets,userA,connectionId,true);
    const pending=await withUserTransaction(pool,userA,async client=>(await client.query(`SELECT count(*)::integer AS count,
      max(ledger_transaction_id::text) AS ledger FROM bank_transactions WHERE bank_account_link_id=$1 AND entry_reference='auto-pending'`,[eurLink])).rows[0]);
    expect(pending.count).toBe(1);
    expect(pending.ledger).toBeTruthy();
    expect((await a.get(`/api/transactions/${pending.ledger}`).expect(200)).body.data).toMatchObject({kind:'income',bankSynced:true});
  });

  it('continues through empty bank pages before importing later pages',async()=>{
    bank.pages.set('A-eur',[[],[tx('page-two','debit','3.14','EUR','Page two')]]);
    try {
      await syncConnection(pool,bank,secrets,userA,connectionId,true);
      const row=await withUserTransaction(pool,userA,async client=>(await client.query(`SELECT match_status,ledger_transaction_id
        FROM bank_transactions WHERE bank_account_link_id=$1 AND entry_reference='page-two'`,[eurLink])).rows[0]);
      expect(row).toMatchObject({match_status:'posted'});
      expect(row.ledger_transaction_id).toBeTruthy();
    } finally {bank.pages.delete('A-eur');}
  });

  it('uses observed bank dates after empty fetches and imports delayed bookings',async()=>{
    bank.entries.set('A-eur',[]);
    bank.entries.set('A-bgn',[]);
    bank.requests=[];
    const empty=await syncConnection(pool,bank,secrets,userA,connectionId,true);
    expect(empty).toMatchObject({fetched:0,created:0});
    const firstRequest=bank.requests.find(x=>x.id==='A-eur')!;
    expect(firstRequest.options.initial).toBe(true);
    expect(firstRequest.options.from).toBeTruthy();
    const lateDate=new Date(Date.now()-20*86400_000).toISOString().slice(0,10);
    expect(firstRequest.options.from!<=lateDate).toBe(true);
    expect(bankFetchFrom(today)).toBe(new Date(Date.parse(`${today}T00:00:00Z`)-90*86400_000).toISOString().slice(0,10));
    bank.entries.set('A-eur',[{...tx('delayed-booking','debit','915.12','EUR','Late bank feed'),occurredOn:lateDate}]);
    const delayed=await syncConnection(pool,bank,secrets,userA,connectionId,true);
    expect(delayed).toMatchObject({fetched:1,newBankTransactions:1,created:1});
    const row=await withUserTransaction(pool,userA,async client=>(await client.query(`SELECT match_status,ledger_transaction_id
      FROM bank_transactions WHERE bank_account_link_id=$1 AND entry_reference='delayed-booking'`,[eurLink])).rows[0]);
    expect(row).toMatchObject({match_status:'posted'});
    expect(row.ledger_transaction_id).toBeTruthy();
  });

  it('does not advance the account cursor when staging fails',async()=>{
    const before=await withUserTransaction(pool,userA,async client=>(await client.query<{last_synced_at:Date}>(
      `SELECT last_synced_at FROM bank_account_links WHERE id=$1`,[eurLink])).rows[0]!.last_synced_at);
    bank.entries.set('A-eur',[tx('failed-import','debit','not-a-number','EUR','Failed import')]);
    await expect(syncConnection(pool,bank,secrets,userA,connectionId,true)).rejects.toMatchObject({code:'invalid_provider_amount'});
    const after=await withUserTransaction(pool,userA,async client=>(await client.query<{last_synced_at:Date}>(
      `SELECT last_synced_at FROM bank_account_links WHERE id=$1`,[eurLink])).rows[0]!.last_synced_at);
    expect(after.getTime()).toBe(before.getTime());
    bank.entries.set('A-eur',[tx('failed-import','debit','916.12','EUR','Recovered import')]);
    expect(await syncConnection(pool,bank,secrets,userA,connectionId,true)).toMatchObject({created:1});
  });

  it('keeps the scheduled worker moving when one connection fails and expires old consent',async()=>{
    const before=await withUserTransaction(pool,userA,async client=>(await client.query<{last_synced_at:Date|null}>(
      `SELECT last_synced_at FROM bank_connections WHERE id=$1`,[secondId])).rows[0]?.last_synced_at);
    await withUserTransaction(pool,userA,async client=>{
      await client.query(`UPDATE bank_connections SET next_sync_at=now()-interval '1 minute'
        WHERE id=ANY($1::uuid[])`,[[connectionId,secondId]]);
    });
    bank.outageAccounts.add('A-eur');
    try {await syncDueConnections(pool,bank,secrets,5,userA);}
    finally {bank.outageAccounts.clear();}
    const results=await withUserTransaction(pool,userA,async client=>(await client.query(`SELECT id,error_code,last_synced_at,
      last_sync_attempt_at,last_sync_failed_at FROM bank_connections WHERE id=ANY($1::uuid[])`,[[connectionId,secondId]])).rows);
    expect(results.find(x=>x.id===connectionId)).toMatchObject({error_code:'sync_failed'});
    expect(results.find(x=>x.id===connectionId)?.last_sync_failed_at).toBeTruthy();
    expect(results.find(x=>x.id===connectionId)?.last_sync_attempt_at).toBeTruthy();
    expect(new Date(results.find(x=>x.id===secondId)?.last_synced_at).getTime()).toBeGreaterThan(new Date(before??0).getTime());
    await withUserTransaction(pool,userA,async client=>{
      await client.query(`UPDATE bank_connections SET consent_expires_at=now()-interval '1 second',next_sync_at=now()-interval '1 minute' WHERE id=$1`,[connectionId]);
    });
    await syncDueConnections(pool,bank,secrets,5,userA);
    const expired=await withUserTransaction(pool,userA,async client=>(await client.query(`SELECT status,error_code FROM bank_connections WHERE id=$1`,[connectionId])).rows[0]);
    expect(expired).toMatchObject({status:'expired',error_code:'consent_expired'});
    await withUserTransaction(pool,userA,async client=>{
      await client.query(`UPDATE bank_connections SET status='active',consent_expires_at=now()+interval '1 day',next_sync_at=now()+interval '1 hour' WHERE id=$1`,[connectionId]);
    });
  });

  it('keeps reference-free imports stable and sends uncertain duplicates to review',async()=>{
    const source = new MockBank();
    const payment = {...tx('no-ref','debit','41.90','EUR','Bakery'),entryReference:null};
    const imported = async () => withUserTransaction(pool,userA,async client=>
      (await client.query(`SELECT identity_key,match_status,ledger_transaction_id FROM bank_transactions
        WHERE bank_account_link_id=$1 AND merchant='Bakery' AND ledger_transaction_id IS NOT NULL ORDER BY id`,[eurLink])).rows);
    const sync = () => syncConnection(pool,source,secrets,userA,connectionId,true);
    source.entries.set('A-eur',[payment]);
    expect(await sync()).toMatchObject({created:1});
    const original = await imported();
    await withUserTransaction(pool,userA,client=>client.query(
      "UPDATE bank_transactions SET identity_key='fp:legacy:1' WHERE ledger_transaction_id=$1",[original[0].ledger_transaction_id]));
    source.entries.set('A-eur',[{...payment,amount:'41.9000'}]);
    expect(await sync()).toMatchObject({created:0,duplicatesSkipped:1});
    expect((await imported())[0].identity_key).toBe('fp:legacy:1');
    source.entries.set('A-eur',[{...payment,description:'Revised bank wording'}]);
    expect(await sync()).toMatchObject({review:1,created:0});
    const review=(await a.get('/api/banking/review').expect(200)).body.data.find((item:any)=>item.merchant==='Bakery');
    expect(review.reviewReason).toBe('possible_duplicate');
    await a.post(`/api/banking/review/${review.id}/ignore-duplicate`).set('Origin',origin).expect(200);
    expect(await sync()).toMatchObject({review:0,created:0});
    expect(await imported()).toHaveLength(1);
    const stable = {...payment,merchant:'Coffee',amount:'42.17',providerTransactionId:'unique-coffee'};
    source.entries.set('A-eur',[stable]);
    expect(await sync()).toMatchObject({created:1});
    source.entries.set('A-eur',[{...stable,description:'Different wording',amount:'42.1700'}]);
    expect(await sync()).toMatchObject({created:0,review:0});
    source.entries.set('A-eur',[{...stable,providerTransactionId:'second-coffee'},stable]);
    expect(await sync()).toMatchObject({created:1});
    source.entries.set('A-eur',[stable,{...stable,providerTransactionId:'second-coffee'}]);
    expect(await sync()).toMatchObject({created:0});
    const same = {...payment,amount:'43.21',merchant:'Bus'};
    source.pages.set('A-eur',[[same],[same]]);
    expect(await sync()).toMatchObject({created:2});
    expect(await sync()).toMatchObject({created:0,duplicatesSkipped:2});
    source.pages.set('A-eur',[[{...same,providerTransactionId:'bus-1'}],[same,same]]);
    expect(await sync()).toMatchObject({created:1,duplicatesSkipped:2});
    expect(await sync()).toMatchObject({created:0,duplicatesSkipped:3});
  });

  it('enforces a shared refund and repayment limit in either order and on edits',async()=>{
    const source = new MockBank();
    const sync = () => syncConnection(pool,source,secrets,userA,connectionId,true);
    source.entries.set('A-eur',[tx('purchase-r','debit','20','EUR','Returns store'),tx('friend-r','credit','10','EUR','Returns friend')]);
    await sync();
    const id = (reference:string) => withUserTransaction(pool,userA,async client=>
      (await client.query('SELECT ledger_transaction_id FROM bank_transactions WHERE bank_account_link_id=$1 AND entry_reference=$2',
        [eurLink,reference])).rows[0].ledger_transaction_id);
    const purchase=await id('purchase-r'), receipt=await id('friend-r');
    const pay = (amount:string) => a.patch(`/api/transactions/${receipt}/repayment`).send({expenseId:purchase,amount});
    await pay('10').expect(200);
    source.entries.set('A-eur',[tx('refund-r','credit','15','EUR','Returns store'),tx('other-r','debit','33.12','EUR','Unrelated store')]);
    expect(await sync()).toMatchObject({review:1,created:1});
    expect(await id('refund-r')).toBeNull();
    const conflict=(await a.get('/api/banking/review').expect(200)).body.data.find((item:any)=>item.merchant==='Returns store');
    expect(conflict.reviewReason).toBe('refund_overlap');
    const post=()=>a.post(`/api/banking/review/${conflict.id}/post`).set('Origin',origin);
    await post().expect(409);
    await a.patch(`/api/transactions/${receipt}`).send({kind:'income',originalTransactionId:null}).expect(200);
    await post().expect(200);
    const refund=await id('refund-r');
    expect((await a.get(`/api/transactions/${refund}`)).body.data.kind).toBe('refund');
    expect(Number((await a.get(`/api/transactions/${purchase}`)).body.data.repaymentCapacity)).toBe(5);
    await pay('5.0001').expect(400).expect(({body})=>expect(body.error.code).toBe('purchase_returns_exceeded'));
    await pay('5').expect(200);
    await a.patch(`/api/transactions/${refund}`).send({amount:'16'}).expect(400);
    await a.patch(`/api/transactions/${purchase}`).send({amount:'19'}).expect(400);
    await a.delete(`/api/transactions/${refund}`).expect(204);
    expect(Number((await a.get(`/api/transactions/${purchase}`)).body.data.repaymentCapacity)).toBe(15);
  });

  it('continues past the first failed account, retries individually and stops at a shared rate limit',async()=>{
    const source = new MockBank();
    const links=await withUserTransaction(pool,userA,async client=>(await client.query(
      'SELECT id,provider_account_id,currency FROM bank_account_links WHERE connection_id=$1 ORDER BY id',[connectionId])).rows);
    const [failed,healthy]=links;
    source.outageAccounts.add(failed.provider_account_id);
    source.entries.set(healthy.provider_account_id,[tx('healthy-after-outage','debit','38.12',healthy.currency,'Healthy account')]);
    await expect(syncConnection(pool,source,secrets,userA,connectionId,true)).rejects.toThrow('mock outage');
    expect(source.requests.map(r=>r.id)).toEqual([failed.provider_account_id,healthy.provider_account_id]);
    const data=(await a.get('/api/banking/connections')).body.data.find((item:any)=>item.id===connectionId);
    expect(data.accounts.find((x:any)=>x.id===failed.id).syncRetryAt).toBeTruthy();
    expect(data.accounts.find((x:any)=>x.id===healthy.id).syncRetryAt).toBeNull();
    await withUserTransaction(pool,userA,async client=>{
      expect((await client.query("SELECT match_status FROM bank_transactions WHERE entry_reference='healthy-after-outage'")).rows[0].match_status).toBe('posted');
      await client.query('UPDATE bank_account_links SET sync_retry_at=now() WHERE id=$1',[failed.id]);
      await client.query('UPDATE bank_connections SET next_sync_at=now() WHERE id=$1',[connectionId]);
    });
    source.outageAccounts.clear();
    source.requests=[];
    await syncConnection(pool,source,secrets,userA,connectionId);
    expect(source.requests.map(r=>r.id)).toEqual([failed.provider_account_id]);
    source.requests=[];
    source.rateLimited=true;
    await expect(syncConnection(pool,source,secrets,userA,connectionId,true)).rejects.toMatchObject({httpStatus:429});
    expect(source.requests).toHaveLength(1);
  });

  it('uses one bank credit for two purchases on separate saves and survives a resync', async () => {
    const records = [tx('meal-small','debit','10','EUR','Meal A'),tx('meal-large','debit','20','EUR','Meal B'),
      tx('friend-credit','credit','15','EUR','Revolut friend')];
    bank.entries.set('A-eur',records);
    await syncConnection(pool,bank,secrets,userA,connectionId,true);
    const ledger = async (reference:string) => withUserTransaction(pool,userA,async client =>
      (await client.query('SELECT ledger_transaction_id FROM bank_transactions WHERE bank_account_link_id=$1 AND entry_reference=$2',
        [eurLink,reference])).rows[0].ledger_transaction_id);
    const small = await ledger('meal-small'), large = await ledger('meal-large'), receipt = await ledger('friend-credit');
    const read = async (id:string) => (await a.get(`/api/transactions/${id}`).expect(200)).body.data;
    const balance = async () => (await a.get(`/api/accounts/${eurAccount}`).expect(200)).body.data.currentBalance;
    const choices = async (id:string) => (await a.get(`/api/transactions?repaymentFor=${id}&currency=EUR&search=Revolut%20friend`).expect(200)).body.data;
    const initial = await balance();
    const path = `/api/transactions/${receipt}/repayment`;
    expect(await choices(small)).toHaveLength(1);
    await b.patch(path).send({expenseId:small,amount:'5'}).expect(404);
    await a.patch(path).send({expenseId:small,amount:'5'}).expect(200);
    expect(Number((await read(small)).netExpenseAmount)).toBe(5);
    const candidates = (await a.get('/api/banking/transfers/candidates').expect(200)).body.data;
    expect(candidates.some((item:any)=>item.merchant==='Meal A')).toBe(false);
    expect(await choices(small)).toHaveLength(0);
    await syncConnection(pool,bank,secrets,userA,connectionId,true);
    expect(Number((await choices(large))[0].availableRepayment)).toBe(10);
    await a.patch(path).send({expenseId:small,amount:'1'}).expect(400);
    await a.patch(path).send({expenseId:large,amount:'10.0001'}).expect(400);
    await a.patch(path).send({expenseId:large,amount:'10'}).expect(200);
    expect(await choices(large)).toHaveLength(0);
    expect(Number((await read(large)).netExpenseAmount)).toBe(10);
    expect(await read(receipt)).toMatchObject({kind:'reimbursement',bankSynced:true,
      reimbursementAllocations:[{expenseId:small,amount:'5'},{expenseId:large,amount:'10'}]});
    expect(await balance()).toBe(initial);
    bank.entries.set('A-eur',[{...records[0]!,status:'CNCL'},tx('after-cancel','debit','17.47','EUR','Later')]);
    expect(await syncConnection(pool,bank,secrets,userA,connectionId,true)).toMatchObject({review:1,created:1});
    expect((await read(small)).voidedAt).toBeNull();
    bank.entries.set('A-eur',[]);
  });

  it('retries incomplete history without advancing the date and rejects repeated page tokens',async()=>{
    await withUserTransaction(pool,userA,client=>client.query('UPDATE bank_account_links SET last_synced_at=NULL WHERE id=$1',[eurLink]));
    const provider = new MockBank();
    const original = provider.transactions.bind(provider);
    provider.transactions = async (id,options) => id==='A-eur'
      ? {transactions:[tx('partial-page','debit','19.12','EUR','Incomplete')],next:'same'}
      : original(id,options);
    await expect(syncConnection(pool,provider,secrets,userA,connectionId,true)).rejects.toMatchObject({code:'WRONG_CONTINUATION_KEY'});
    bank.requests=[];
    const single = createPool(config.databaseUrl,1);
    try { await syncConnection(single,bank,secrets,userA,connectionId,true); }
    finally { await single.end(); }
    expect(bank.requests.find(item=>item.id==='A-eur')!.options.from).toBeUndefined();
  });

  it('matches manual investment, debt and recurring debits without posting another charge',async()=>{
    const source=new MockBank();
    const create=async(path:string,body:object)=>(await a.post('/api/'+path).send(body).expect(201)).body.data.id;
    const assetId=await create('assets',{name:'Matched fund',classification:'appreciating',currency:'EUR',
      acquisitionDate:today,initialContribution:'100',currentValue:'100'});
    const liabilityId=await create('liabilities',{name:'Matched loan',currency:'EUR',originalPrincipal:'500',
      outstandingBalance:'500',annualInterestRate:'0',openedOn:today});
    const ruleId=await create('recurring-rules',{name:'Matched bill',kind:'expense',currency:'EUR',sourceAccountId:eurAccount,
      amount:'71.03',intervalCount:1,intervalUnit:'month',startsOn:today,nextDueOn:today});
    const base={currency:'EUR',sourceAccountId:eurAccount,occurredAt:today+'T12:00:00Z'};
    await create('transactions',{...base,kind:'asset_purchase',assetId,amount:'71.01'});
    await create('transactions',{...base,kind:'liability_payment',liabilityId,amount:'71.02'});
    await create('transactions',{...base,kind:'expense',method:'recurring',recurringRuleId:ruleId,amount:'71.03'});
    source.entries.set('A-eur',['71.01','71.02','71.03'].map(amount=>tx('manual-'+amount,'debit',amount,'EUR','Matched')));
    const balance=async()=>(await a.get('/api/accounts/'+eurAccount)).body.data.currentBalance;
    const before=await balance();
    expect(await syncConnection(pool,source,secrets,userA,connectionId,true)).toMatchObject({merged:3,created:0});
    expect(await balance()).toBe(before);
  });

  it('requires an exact fee and keeps separate booking dates and locked bank amounts',async()=>{
    const source=new MockBank();
    const yesterday=new Date(Date.now()-86400000).toISOString().slice(0,10);
    source.entries.set('A-eur',[{...tx('dated-out','debit','51.25','EUR','Date test'),occurredOn:yesterday}]);
    source.entries.set('SECOND-eur',[tx('dated-in','credit','50','EUR','Date test')]);
    for (const id of [connectionId,secondId]) await syncConnection(pool,source,secrets,userA,id,true);
    const legs=()=>withUserTransaction(pool,userA,async client=>(await client.query(`SELECT b.id,b.direction,t.id AS ledger,t.amount,
      (t.occurred_at AT TIME ZONE u.timezone)::date::text AS posted FROM bank_transactions b
      JOIN transactions t ON t.id=b.ledger_transaction_id JOIN users u ON u.id=t.user_id
      WHERE b.entry_reference IN ('dated-in','dated-out') ORDER BY b.direction`)).rows);
    const [credit,debit]=await legs();
    await a.patch('/api/transactions/'+debit.ledger).send({amount:'50'}).expect(400);
    const pair=(fee?:string)=>a.post('/api/banking/transfers/pair').set('Origin',origin).send({debitId:debit.id,creditId:credit.id,fee});
    await pair().expect(409);
    await pair('1.25').expect(200);
    expect((await legs()).map(x=>[x.posted,Number(x.amount)])).toEqual([[today,50],[yesterday,50]]);
    expect(Number((await a.get('/api/transactions?search=Bank%20transfer%20fee')).body.data[0].amount)).toBe(1.25);
    const paired=await legs();
    await a.delete('/api/transactions/'+paired[0].ledger).expect(204);
    for (const id of [connectionId,secondId]) await syncConnection(pool,source,secrets,userA,id,true);
    expect(await legs()).toHaveLength(0);
    expect((await a.get('/api/transactions?search=Bank%20transfer%20fee')).body.data).toHaveLength(0);
  });

  it('retries temporary session errors and never reactivates a disconnected session',async()=>{
    const provider = new MockBank();
    const temporary: BankingProvider = Object.assign(provider,{sessionStatus:async ()=>'error' as const});
    await expect(syncConnection(pool,temporary,secrets,userA,secondId,true)).rejects.toMatchObject({code:'provider_unavailable'});
    provider.sessionStatus=async()=>{
      await a.post(`/api/banking/connections/${secondId}/disconnect`).set('Origin',origin).expect(204);
      throw new Error('outage after disconnect');
    };
    await expect(syncConnection(pool,provider,secrets,userA,secondId,true)).rejects.toThrow('outage after disconnect');
    expect((await a.get('/api/banking/connections').expect(200)).body.data.find((x:any)=>x.id===secondId)).toMatchObject({status:'disconnected',nextSyncAt:null});
  });

  it('expires consent and disconnects without deleting imported ledger entries',async()=>{
    bank.expired=true;
    await expect(syncConnection(pool,bank,secrets,userA,connectionId,true)).rejects.toMatchObject({code:'EXPIRED_SESSION'});
    const list=await a.get('/api/banking/connections').expect(200);
    expect(list.body.data.find((x:any)=>x.id===connectionId).status).toBe('expired');
    const before=await a.get('/api/transactions?limit=100').expect(200);
    await a.post(`/api/banking/connections/${connectionId}/disconnect`).set('Origin',origin).expect(204);
    expect((await a.get('/api/banking/connections').expect(200)).body.data.find((x:any)=>x.id===connectionId).status).toBe('disconnected');
    await a.delete(`/api/banking/connections/${connectionId}/data`).set('Origin',origin).expect(204);
    expect((await a.get('/api/banking/connections').expect(200)).body.data).toHaveLength(1);
    if ((await a.get('/api/banking/connections')).body.data[0].status!=='disconnected')
      await a.post(`/api/banking/connections/${secondId}/disconnect`).set('Origin',origin).expect(204);
    await a.delete(`/api/banking/connections/${secondId}/data`).set('Origin',origin).expect(204);
    expect((await a.get('/api/banking/connections').expect(200)).body.data).toEqual([]);
    const after=await a.get('/api/transactions?limit=100').expect(200);
    expect(after.body.meta.total).toBe(before.body.meta.total);
  });

  it('keeps mocked production history in review until the owner completes initial reconciliation',async()=>{
    const productionOrigin='https://spendime.example.test';
    const productionKey=Buffer.alloc(32,8).toString('base64');
    const productionSecrets=new BankingSecrets(productionKey);
    const productionBank:BankingProvider={
      id:'enable_banking', environment:'production',
      institutions:country=>bank.institutions(country),
      begin:input=>bank.begin(input), complete:code=>bank.complete(code),
      sessionStatus:id=>bank.sessionStatus(), balance:id=>bank.balance(id),
      transactions:(id,options)=>bank.transactions(id), disconnect:id=>bank.disconnect(),
    };
    bank.expired=false;
    const productionConfig={...config,nodeEnv:'production' as const,bankingProductionEnabled:true,bankingOwnerUserId:userA,
      bankingProductionEncryptionKeyB64:productionKey,
      bankingProductionRedirectUri:`${productionOrigin}/api/banking/callback`,appOrigin:productionOrigin};
    const productionApp=createApp(pool,productionConfig,productionBank);
    const start=await request(productionApp).post('/api/banking/connections')
      .set('Cookie',cookieA).set('Origin',productionOrigin)
      .send({country:'BG',name:'Mock ASPSP'}).expect(201);
    const state=new URL(start.body.data.authorizationUrl).searchParams.get('state');
    await request(productionApp).get(`/api/banking/callback?state=${state}&code=PROD`)
      .set('Cookie',cookieA).expect(303);
    const connectionId=start.body.data.connectionId;
    const sandboxConnectionId=await withUserTransaction(pool,userA,async client=>(await client.query<{id:string}>(
      `INSERT INTO bank_connections(user_id,provider,environment,institution_name,institution_country)
       VALUES($1,'enable_banking','sandbox','Mock ASPSP','BG') RETURNING id`,[userA])).rows[0]!.id);
    const list=await request(productionApp).get('/api/banking/connections').set('Cookie',cookieA).expect(200);
    expect(list.body.data).toHaveLength(1);
    await request(productionApp).post(`/api/banking/connections/${sandboxConnectionId}/renew`)
      .set('Cookie',cookieA).set('Origin',productionOrigin).expect(404);
    const linkId=list.body.data[0].accounts.find((item:any)=>item.currency==='EUR').id;
    bank.entries.set('PROD-eur',[tx('production-history','debit','12.00','EUR','Store')]);
    await request(productionApp).post(`/api/banking/links/${linkId}/link`)
      .set('Cookie',cookieA).set('Origin',productionOrigin).send({accountId:null}).expect(200);
    await syncConnection(pool,productionBank,productionSecrets,userA,connectionId,true);
    const staged=await withUserTransaction(pool,userA,async client=>(await client.query(
      `SELECT id,match_status,ledger_transaction_id FROM bank_transactions WHERE entry_reference='production-history'`)).rows[0]);
    expect(staged).toMatchObject({match_status:'review',ledger_transaction_id:null});
    await request(productionApp).post(`/api/banking/links/${linkId}/complete-initial-review`)
      .set('Cookie',cookieA).set('Origin',productionOrigin).expect(409);
    await request(productionApp).post(`/api/banking/review/${staged.id}/post`)
      .set('Cookie',cookieA).set('Origin',productionOrigin).expect(200);
    await request(productionApp).post(`/api/banking/links/${linkId}/complete-initial-review`)
      .set('Cookie',cookieA).set('Origin',productionOrigin).expect(200);
    const future=new Date(Date.now()+2*86400_000).toISOString().slice(0,10);
    bank.entries.set('PROD-eur',[tx('production-history','debit','12.00','EUR','Store'),
      {...tx('production-future','credit','5.00','EUR','Payer'),occurredOn:future}]);
    await syncConnection(pool,productionBank,productionSecrets,userA,connectionId,true);
    const result=await withUserTransaction(pool,userA,async client=>(await client.query(
      `SELECT bt.match_status,t.kind,t.category_id FROM bank_transactions bt
       JOIN transactions t ON t.id=bt.ledger_transaction_id WHERE bt.entry_reference='production-future'`)).rows[0]);
    expect(result).toMatchObject({match_status:'posted',kind:'income',category_id:null});
    await withUserTransaction(pool,userA,async client=>{await client.query('DELETE FROM bank_connections WHERE id=$1',[sandboxConnectionId]);});
  });
});
