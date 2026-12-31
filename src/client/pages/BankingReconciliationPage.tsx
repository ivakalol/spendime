import { useInterface } from '../newInterface/Interface';
import { useLanguage } from '../i18n';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useState } from 'react';
import { apiRequest, jsonBody } from '../api/client';
import { useMe } from '../api/queries';
import type { ApiEnvelope } from '../api/types';
import { Badge, Button, Card, ErrorState, FormError, LoadingState, PageHeader, Select, Field } from '../components/ui';
import { formatInTimezone } from '../utils/dateTime';
import { formatMoney } from '../utils/money';

type Review = { reviewReason?:'possible_duplicate'|'refund_overlap'|null; id:string; bankAccountLinkId:string; accountName:string; direction:string; amount:string; currency:string; occurredOn:string; merchant:string|null; description:string|null; ledgerTransactionId:string|null; proposedAmount:string|null; proposedCurrency:string|null; proposedOccurredOn:string|null };
type Candidate = { id:string; description:string|null; merchant:string|null; amount:string; currency:string; occurredAt:string; kind:string };
type BankLink = { id:string; name:string; linkMode:'new'|'existing'|null; lastSyncedAt:string|null; automaticPostAfter:string|null; historyIgnoredBefore:string|null; unresolvedReviewCount:number };
type Connection = { id:string; accounts:BankLink[] };
const get = async <T,>(path:string) => (await apiRequest<ApiEnvelope<T>>(path)).data;
const post = async (path:string, body?:unknown) => apiRequest(path,{method:'POST',...(body===undefined?{}:jsonBody(body))});

export default function BankingReconciliationPage() {
  const { isNew } = useInterface();
  const { t } = useLanguage();

  const qc=useQueryClient();
  const production=useMe().data?.bankingEnvironment==='production';
  const [page,setPage]=useState(0);
  const reviews=useQuery({queryKey:['banking','review',page],queryFn:()=>get<Review[]>('/api/banking/review?limit=26&offset='+page*25)});
  const connections=useQuery({queryKey:['banking','connections'],queryFn:()=>get<Connection[]>('/api/banking/connections')});
  const complete=useMutation({mutationFn:(id:string)=>post(`/api/banking/links/${id}/complete-initial-review`),onSuccess:()=>qc.invalidateQueries({queryKey:['banking']})});
  const refresh=async()=>{await Promise.all([qc.invalidateQueries({queryKey:['banking']}),qc.invalidateQueries({queryKey:['transactions']}),qc.invalidateQueries({queryKey:['dashboard']}),qc.invalidateQueries({queryKey:['accounts']}),qc.invalidateQueries({queryKey:['projects']}),qc.invalidateQueries({queryKey:['events']})]);};
  const [notice,setNotice]=useState('');
  const startToday=useMutation({mutationFn:(id:string)=>post(`/api/banking/links/${id}/start-from-today`),onSuccess:async()=>{
    setNotice('Imported history was ignored. Your manual transactions and recorded balance were kept. New items booked today still need review; later booking dates can post automatically.');
    await refresh();
  }});
  const existing=connections.data?.flatMap(connection=>connection.accounts.filter(link=>link.linkMode==='existing'||(production&&link.linkMode==='new')))??[];
  return <>
    <PageHeader eyebrow="Open banking" title="Bank reconciliation" description="Keep your manual history and start bank imports from today, or review historical items individually. Changes to previously imported entries always need review." />
    {isNew && Boolean(reviews.data?.length) && <a className="xp-link mr-5" href="#bank-queue">{t('Items needing review')} ↓</a>}
    <Link to="/app/banking" className="mb-5 inline-flex min-h-11 items-center text-sm font-semibold text-brand underline">{t("Back to Banking")}</Link>
    {notice&&<Card className="mb-4"><p role="status" className="text-sm">{t(notice)}</p></Card>}
    {connections.isPending||reviews.isPending?<LoadingState/>:connections.isError?<ErrorState error={connections.error} retry={()=>connections.refetch()}/>:reviews.isError?<ErrorState error={reviews.error} retry={()=>reviews.refetch()}/>:<>
      {existing.map(link=>{
        const unresolved=link.unresolvedReviewCount;
        return <Card key={link.id} className="mb-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-bold">{link.name}</h2><p className="text-sm text-muted">{t(unresolved === 1 ? '{count} item still needs a decision.' : '{count} items still need a decision.', {count:unresolved})}</p></div><Badge tone={link.automaticPostAfter?'positive':'warning'}>{link.automaticPostAfter?t("Future imports automatic"):t("Initial review")}</Badge></div>
          {link.historyIgnoredBefore?<p className="mt-3 text-sm text-muted">{t("Manual history kept. Bank items dated before ")}{link.historyIgnoredBefore}{t(" stay ignored. New items on the start date need review to prevent duplicates.")}</p>:<div className="mt-3 rounded-2xl border border-brand/10 p-3"><p className="text-sm font-semibold">{t("Already tracking this account manually?")}</p><p className="mt-1 text-sm text-muted">{t("Keep your recorded transactions and balance. Ignore the imported backlog, including items already fetched today, and start importing new activity. New items booked today still need review; later dates can post automatically.")}</p><Button className="mt-3" disabled={!link.lastSyncedAt||startToday.isPending} loading={startToday.isPending&&startToday.variables===link.id} onClick={()=>{
            if(confirm(t('Start importing from today for {name}? Unposted bank items already imported through today will be ignored. Your manual transactions and balance will stay unchanged. New items booked today still need review.', {name:link.name})))startToday.mutate(link.id);
          }}>{t("Start importing from today")}</Button>{!link.lastSyncedAt&&<p className="mt-2 text-sm text-muted">{t("Sync this bank account first.")}</p>}<FormError error={startToday.variables===link.id?startToday.error:null}/></div>}
          {!link.automaticPostAfter&&<><p className="mt-3 text-sm text-muted">{t("Match a manual entry or post each historical movement below. Once the first bank sync is complete and none remain, enable automatic posting for later booking dates.")}</p><Button className="mt-3" disabled={!link.lastSyncedAt||unresolved>0||complete.isPending} onClick={()=>complete.mutate(link.id)}>{t("Complete initial review")}</Button><FormError error={complete.error}/></>}
        </Card>;
      })}
      <Card><h2 id={isNew ? 'bank-queue' : undefined} tabIndex={isNew ? -1 : undefined} className="font-bold">{t("Items needing review")}</h2>{reviews.data?.length?reviews.data.slice(0,25).map(item=><ReviewRow key={item.id} item={item} refresh={refresh}/>):<p className="mt-3 text-sm text-muted">{t("No bank movements need review.")}</p>}</Card>
    {(page>0 || (reviews.data?.length??0)>25) && <div className="flex justify-between"><Button disabled={!page} onClick={()=>setPage(page-1)}>{t('Previous')}</Button><Button disabled={(reviews.data?.length??0)<=25} onClick={()=>setPage(page+1)}>{t('Next')}</Button></div>}
    </>}
  </>;
}

function ReviewRow({item,refresh}:{item:Review;refresh:()=>Promise<void>}) {
  const { t } = useLanguage();

  const [selected,setSelected]=useState('');
  const timezone=useMe().data?.timezone??'UTC';
  const candidates=useQuery({queryKey:['banking','candidates',item.id],queryFn:()=>get<Candidate[]>(`/api/banking/review/${item.id}/candidates`),enabled:!item.ledgerTransactionId});
  const postTx=useMutation({mutationFn:()=>post(`/api/banking/review/${item.id}/post`),onSuccess:refresh});
  const match=useMutation({mutationFn:()=>post(`/api/banking/review/${item.id}/match`,{transactionId:selected}),onSuccess:refresh});
  const ignore=useMutation({mutationFn:()=>post(`/api/banking/review/${item.id}/ignore-duplicate`),onSuccess:refresh});
  const keep=useMutation({mutationFn:()=>post(`/api/banking/review/${item.id}/keep`),onSuccess:refresh});
  return <div className="mt-3 rounded-2xl border border-brand/10 p-3"><p className="break-words text-sm font-semibold">{item.occurredOn} · {item.accountName} · {item.merchant||item.description||t('Bank transaction')}</p><p className="money-value text-sm font-semibold">{item.direction==='credit'?'+':'−'}{formatMoney(item.amount,item.currency)}</p>
    {item.reviewReason==='possible_duplicate' && <div className="my-2 grid gap-2 text-sm text-amber-800">
      <p>{t('Possible duplicate. Check your recorded transactions before posting this payment.')}</p>
      <Button variant="secondary" disabled={postTx.isPending||match.isPending} loading={ignore.isPending} onClick={()=>ignore.mutate()}>{t('Ignore duplicate')}</Button>
    </div>}
    {item.reviewReason==='refund_overlap' && <p className="my-2 text-sm text-amber-800">{t('This refund would exceed the purchase amount. Check earlier refunds and repayments before posting it.')}</p>}
    {item.ledgerTransactionId?<div className="mt-2"><p className="mb-2 text-sm text-amber-800">{t("The bank changed this record after import. Your existing ledger entry was preserved. ")}{(item.proposedAmount||item.proposedCurrency)&&t('Bank now reports {amount}.', {amount:formatMoney(item.proposedAmount||item.amount,item.proposedCurrency||item.currency)})} {item.proposedOccurredOn&&t('New date: {date}.', {date:item.proposedOccurredOn})}</p><Button variant="secondary" disabled={keep.isPending} onClick={()=>keep.mutate()}>{t("Keep existing entry")}</Button></div>:<div className="mt-2 flex flex-wrap gap-2"><div className="min-w-0 w-full"><Field label="Matching existing transaction"><Select aria-label="Matching existing transaction" value={selected} onChange={event=>setSelected(event.target.value)}><option value="">{t("Choose an existing entry")}</option>{candidates.data?.map(candidate=><option translate="no" key={candidate.id} value={candidate.id}>{formatInTimezone(candidate.occurredAt,timezone)} · {candidate.description||candidate.merchant||t(candidate.kind)} · {formatMoney(candidate.amount,candidate.currency)}</option>)}</Select></Field></div>{candidates.isPending&&<p role="status" className="text-sm text-muted">{t("Finding matching entries…")}</p>}{candidates.isError&&<ErrorState error={candidates.error} retry={()=>candidates.refetch()}/>}<Button variant="secondary" disabled={!selected||match.isPending||postTx.isPending||ignore.isPending} onClick={()=>match.mutate()}>{t("Match entry")}</Button><Button loading={postTx.isPending} disabled={match.isPending||ignore.isPending} onClick={()=>postTx.mutate()}>{t("Post as new")}</Button></div>}<FormError error={postTx.error||match.error||keep.error||ignore.error}/></div>;
}
