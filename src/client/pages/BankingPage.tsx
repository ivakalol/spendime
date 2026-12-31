import { useInterface } from '../newInterface/Interface';
import { useLanguage, translate, getLanguage } from '../i18n';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Landmark, RefreshCw, Unplug } from 'lucide-react';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { apiRequest, jsonBody } from '../api/client';
import { keys, useAccounts, useMe } from '../api/queries';
import type { Account, ApiEnvelope } from '../api/types';
import { Badge, Button, Card, EmptyState, ErrorState, Field, FormError, Input, LoadingState, PageHeader, Select } from '../components/ui';
import { formatInTimezone } from '../utils/dateTime';
import { formatMoney } from '../utils/money';

type Institution = { name:string; country:string; beta:boolean };
type Link = { syncRetryAt?:string|null; id:string; name:string; currency:string; accountId:string|null; linkMode:string|null; automaticPostAfter:string|null; reviewCount:number; reportedBalance:string|null; balanceAsOf:string|null; balanceStatus:string; lastSyncedAt:string|null; ledgerBalance:string|null };
type Connection = { syncing:boolean; canSync?:boolean; id:string; provider:string; environment:string; institutionName:string; institutionCountry:string; status:string; consentExpiresAt:string|null; lastSyncedAt:string|null; nextSyncAt:string|null; errorCode:string|null; accounts:Link[] };
type SyncResult = { fetched:number;booked:number;pending:number;newBankTransactions:number;
  updatedBankTransactions:number;duplicatesSkipped:number;ignored:number;review:number;
  merged:number;created:number;unlinked:number;accounts:number };
const get = async <T,>(path:string) => (await apiRequest<ApiEnvelope<T>>(path)).data;
const post = async <T,>(path:string, body?:unknown) => (await apiRequest<ApiEnvelope<T>>(path,{method:'POST',...(body===undefined?{}:jsonBody(body))})).data;
const date = (value:string|null, timezone:string) => value ? formatInTimezone(value, timezone) : translate(getLanguage(), 'Not yet');

export default function BankingPage() {
  const { isNew } = useInterface();
  const { t } = useLanguage();

  const qc=useQueryClient();
  const me=useMe();
  const production=me.data?.bankingEnvironment==='production';
  const timezone=me.data?.timezone??'UTC';
  const [country,setCountry]=useState('BG'); const [search,setSearch]=useState('');
  const [notice,setNotice]=useState(new URLSearchParams(location.search).get('result'));
  const [syncResults,setSyncResults]=useState<Record<string,SyncResult>>({});
  const institutions=useQuery({queryKey:['banking','institutions',country],queryFn:()=>get<Institution[]>(`/api/banking/institutions?country=${country}`),retry:false});
  const connections=useQuery({queryKey:['banking','connections'],queryFn:()=>get<Connection[]>('/api/banking/connections'),refetchInterval:30_000,retry:false});
  const accounts=useAccounts(false);
  const refresh=async()=>{await Promise.all([qc.invalidateQueries({queryKey:['banking']}),qc.invalidateQueries({queryKey:keys.accounts}),qc.invalidateQueries({queryKey:keys.transactions}),qc.invalidateQueries({queryKey:keys.dashboard}),qc.invalidateQueries({queryKey:keys.projects}),qc.invalidateQueries({queryKey:keys.events})]);};
  const connect=useMutation({mutationFn:(bank:Institution)=>post<{authorizationUrl:string}>('/api/banking/connections',{country:bank.country,name:bank.name}),onSuccess:(value)=>{location.assign(value.authorizationUrl);}});
  const renew=useMutation({mutationFn:(id:string)=>post<{authorizationUrl:string}>(`/api/banking/connections/${id}/renew`),onSuccess:(value)=>{location.assign(value.authorizationUrl);}});
  // Even a failed sync changes its retry schedule and may stage bank history.
  const sync=useMutation({mutationFn:(id:string)=>post<SyncResult>(`/api/banking/connections/${id}/sync`),
    onMutate:(id)=>setSyncResults(previous=>{const next={...previous};delete next[id];return next;}),
    onSuccess:(result,id)=>setSyncResults(previous=>({...previous,[id]:result})),onSettled:refresh});
  const disconnect=useMutation({mutationFn:(id:string)=>apiRequest(`/api/banking/connections/${id}/disconnect`,{method:'POST'}),onSuccess:refresh});
  const forget=useMutation({mutationFn:(id:string)=>apiRequest(`/api/banking/connections/${id}/data`,{method:'DELETE'}),onSuccess:refresh});
  const link=useMutation({mutationFn:({id,accountId}:{id:string;accountId:string|null})=>post(`/api/banking/links/${id}/link`,{accountId}),onSuccess:refresh});
  const reconcile=useMutation({mutationFn:(id:string)=>post(`/api/banking/links/${id}/reconcile`),onSuccess:refresh});
  const bankList=institutions.data?.filter((item)=>item.name.toLocaleLowerCase().includes(search.toLocaleLowerCase())) ?? [];
  const [addingBank, setAddingBank] = useState(false);
  const connected = Boolean(connections.data?.length);
  return <>
    <PageHeader eyebrow="Open banking" title="Banking" description="Connect a bank through its secure authorization page." />
    <Card className="mb-3 border-amber-200 sm:mb-5 bg-amber-50/70"><div className="flex flex-wrap items-center gap-2"><Badge tone="warning">{production?t("Restricted production"):t("Sandbox / evaluation")}</Badge><p className="text-sm text-muted">{production?t("Only accounts linked in Enable Banking Restricted Mode can be accessed. Review the first booked import before enabling future automatic posting."):t("Availability and bank behavior depend on Enable Banking. Public production access requires separate approval.")}</p></div></Card>
    {notice && <Card className="mb-3 sm:mb-5"><p className="text-sm">{notice==='connected'?t("Bank authorization completed. Link each account below to import it."):t("Bank authorization was not completed. You can try again.")}</p><Button variant="ghost" onClick={()=>{setNotice(null);history.replaceState({},'',location.pathname);}}>{t("Dismiss")}</Button></Card>}
    {isNew && connected && <div className="xp-related">
      <Button variant="secondary" aria-expanded={addingBank} onClick={() => setAddingBank(!addingBank)}>{addingBank ? t('Cancel') : t('Connect a bank')}</Button>
      <RouterLink to="/app/banking/reconciliation">{t('Bank reconciliation')} →</RouterLink>
    </div>}
    {(!isNew || !connected || addingBank) && <Card className="mb-3 sm:mb-5"><div className="mb-4 flex items-center gap-2"><Landmark className="size-5 text-brand"/><h2 className="font-bold">{t("Connect a bank")}</h2></div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-[140px_1fr] sm:gap-3"><Field label="Country"><Select value={country} onChange={(e)=>setCountry(e.target.value)}><option value="BG">{t("Bulgaria")}</option><option value="DE">{t("Germany")}</option><option value="FR">{t("France")}</option><option value="NL">{t("Netherlands")}</option></Select></Field><Field label="Search banks"><Input value={search} onChange={(e)=>setSearch(e.target.value)} placeholder="Search by bank name" /></Field></div>
      {institutions.isPending?<LoadingState label="Loading available banks…"/>:institutions.isError?<ErrorState error={institutions.error} retry={()=>institutions.refetch()}/>:<div role="region" aria-label={t("Available banks")} tabIndex={0} className="mt-3 grid max-h-64 sm:mt-4 gap-2 overflow-auto overscroll-contain">{bankList.length?bankList.map((bank)=><div key={`${bank.country}:${bank.name}`} className="flex items-center justify-between gap-2 rounded-2xl border border-brand/10 px-3 py-2"><span className="min-w-0 flex-1 break-words text-sm font-medium">{bank.name} {bank.beta&&<Badge tone="warning">{t("Beta")}</Badge>}</span><Button variant="secondary" disabled={connect.isPending} onClick={()=>connect.mutate(bank)}>{t("Connect")}</Button></div>):<p className="py-4 text-sm text-muted">{t("No matching banks were returned for this country.")}</p>}</div>}
      <FormError error={connect.error}/><p className="mt-3 text-xs text-muted">{t("Spendime never asks for your banking password. Authorization happens with your bank through Enable Banking.")}</p>
    </Card>}
    <div className="mb-3 flex items-center justify-between"><h2 className="text-lg font-bold">{t("Connected banks")}</h2><Button variant="ghost" onClick={()=>refresh()}><RefreshCw className="size-4"/>{t("Refresh")}</Button></div>
    {connections.isPending?<LoadingState/>:connections.isError?<ErrorState error={connections.error} retry={()=>connections.refetch()}/>:!connections.data?.length?<EmptyState icon={<Landmark/>} title="No banks connected" description="Select a bank above to start a secure authorization."/>:<div className="grid gap-4">{connections.data.map((connection)=><Card key={connection.id}><div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="break-words font-bold">{connection.institutionName}</h3><p className="text-xs text-muted">{t("Last sync: ")}{date(connection.lastSyncedAt,timezone)}{t(" · Consent ends: ")}{date(connection.consentExpiresAt,timezone)}</p></div><Badge tone={connection.syncing?'info':connection.status==='active'?'positive':'warning'}>{connection.syncing?t("Syncing…"):t(connection.status.replaceAll('_',' '))}</Badge></div>
      {connection.errorCode&&<p className="mt-2 text-sm text-amber-800">{connection.errorCode==='sync_failed'&&connection.accounts.some(item=>item.syncRetryAt)?t("Some accounts could not sync. Successful imports were saved."):connection.errorCode==='consent_expired'?t("Authorization expired. Renew to resume syncing."):connection.errorCode==='rate_limited'?t("Bank requests are temporarily limited. Sync will retry later."):connection.errorCode==='bank_account_already_connected'?t("This account is already connected. Use the existing connected bank below."):connection.errorCode==='authorization_exchange_failed'?t("Bank authorization could not be completed. Reconnect to start a fresh attempt."):connection.errorCode==='bank_currency_changed'?t("The bank changed the account currency. Review the existing account before importing more history."):connection.errorCode==='authorization_failed'?t("Authorization failed. Renew and try again."):connection.errorCode==='remote_revocation_unconfirmed'?t("Local access was removed, but the bank did not confirm remote revocation. Revoke Spendime in your bank settings if needed."):t("The last sync failed. Try again later.")}</p>}
      <div className="mt-4 grid gap-3">{connection.accounts.map((item)=><BankLink key={item.id} item={item} accounts={accounts.data??[]} link={link} reconcile={reconcile} canLink={connection.status==='active'} production={production}/>)}</div>
      <SyncSummary result={syncResults[connection.id]}/>
      <p className="mt-3 text-xs text-muted">{connection.syncing?t("Your bank data is updating. This page refreshes automatically."):connection.nextSyncAt?t('Automatic sync enabled · Next automatic sync: {date}', {date: date(connection.nextSyncAt,timezone)}):connection.status==='authorizing'?t("Finish authorization with your bank to start importing."):connection.status==='active'?t("Ready to sync"):t("Reconnect to resume importing.")}</p><div className="mt-4 flex flex-wrap gap-2"><Button variant="secondary" disabled={connection.syncing||sync.isPending||connection.status!=='active'||!(connection.canSync??(!connection.nextSyncAt||new Date(connection.nextSyncAt)<=new Date()))} onClick={()=>sync.mutate(connection.id)}><RefreshCw className="size-4"/>{t("Sync now")}</Button><Button variant="secondary" disabled={renew.isPending} onClick={()=>renew.mutate(connection.id)}>{t("Reconnect")}</Button><Button variant="danger" disabled={disconnect.isPending||connection.status==='disconnected'} onClick={()=>{if(confirm(t('Disconnect {name}? Imported transactions remain in your ledger.', {name: connection.institutionName})))disconnect.mutate(connection.id);}}><Unplug className="size-4"/>{t("Disconnect")}</Button>{connection.status==='disconnected'&&<Button variant="danger" disabled={forget.isPending} onClick={()=>{if(confirm(t('Remove stored bank connection and staging data? Imported ledger entries remain.')))forget.mutate(connection.id);}}>{t("Remove bank data")}</Button>}</div><FormError error={(sync.variables===connection.id?sync.error:null)||(renew.variables===connection.id?renew.error:null)||(disconnect.variables===connection.id?disconnect.error:null)||(forget.variables===connection.id?forget.error:null)}/>
    </Card>)}</div>}
  </>;
}

function SyncSummary({result}:{result:SyncResult|undefined}) {
  const { t } = useLanguage();

  if(!result)return null;
  return <p role="status" className="mt-3 text-xs text-muted">{t("Fetched ")}{result.fetched} ({result.booked}{t(" booked, ")}{result.pending}{t(" pending) · New ")}{result.newBankTransactions}{t(" · Merged ")}{result.merged}{t(" · Created ")}{result.created}{t(" · Review ")}{result.review}{t(" · Unlinked ")}{result.unlinked}</p>;
}

function BankLink({item,accounts,link,reconcile,canLink,production}:{item:Link;accounts:Account[];link:any;reconcile:any;canLink:boolean;production:boolean}) {
  const { t } = useLanguage();

  const [selected,setSelected]=useState('');
  const timezone=useMe().data?.timezone??'UTC';
  return <div className="rounded-2xl border border-brand/10 p-3"><div className="flex flex-wrap items-start justify-between gap-2"><div><p className="font-semibold">{item.name} · {item.currency}</p><p className="text-xs text-muted">{t("Last sync: ")}{date(item.lastSyncedAt,timezone)}</p></div><Badge tone={item.accountId?'positive':'warning'}>{item.accountId?t("Linked"):t("Needs linking")}</Badge></div>
    {canLink && item.syncRetryAt && <p className="mt-2 text-sm text-amber-800">{t('Account retry scheduled for {date}',{date:date(item.syncRetryAt,timezone)})}</p>}
    {item.reportedBalance!==null&&<p className="mt-2 text-sm">{t("Bank balance: ")}<strong className="money-value">{formatMoney(item.reportedBalance,item.currency)}</strong>{item.ledgerBalance!==null&&<>{t(" · Recorded balance: ")}<strong className="money-value">{formatMoney(item.ledgerBalance,item.currency)}</strong></>}</p>}
    {!item.accountId&&canLink?<div className="mt-3 flex flex-wrap gap-2"><Button disabled={link.isPending} onClick={()=>link.mutate({id:item.id,accountId:null})}>{t("Add as a new account")}</Button><Select aria-label="Link to existing money account" value={selected} onChange={(e)=>setSelected(e.target.value)}><option value="">{t("Already tracking this account?")}</option>{accounts.filter((a)=>a.currency===item.currency&&!a.isArchived).map((a)=><option translate="no" key={a.id} value={a.id}>{a.name}</option>)}</Select><Button variant="secondary" disabled={!selected||link.isPending} onClick={()=>link.mutate({id:item.id,accountId:selected})}>{t("Link existing")}</Button><p className="w-full text-xs text-muted">{production?t("The first imported history requires review before future automatic posting."):t("Existing accounts require historical reconciliation before future imports can post automatically.")}</p></div>:item.accountId&&(item.reviewCount>0||((production||item.linkMode==='existing')&&!item.automaticPostAfter))?<RouterLink className="mt-3 inline-flex min-h-11 items-center text-sm font-semibold text-brand underline" to="/app/banking/reconciliation">{t("Review bank items")}{item.reviewCount>0?` (${item.reviewCount})`:''}</RouterLink>:null}
    {item.accountId&&item.balanceStatus!=='reconciled'&&<p className="mt-3 text-xs text-muted">{t("Bank and recorded balances may differ while history is being reviewed. Set your opening balance from a dated bank statement in Accounts; pending payments can affect the bank balance.")}</p>}
    <FormError error={link.error||reconcile.error}/>
  </div>;
}
