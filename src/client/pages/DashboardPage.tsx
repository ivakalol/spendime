import { ExperimentalHome } from '../ExperimentalHome';
import { useInterface } from '../newInterface/Interface';
import { Overview } from '../newInterface/Overview';
import { CalendarDays, ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { Fragment, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useDashboard, useMe, useSavePreferences, useTransactions } from '../api/queries';
import { Button, Card, ErrorState, Field, FormError, Input, LoadingState, Modal } from '../components/ui';
import { CurrencySelect } from '../components/CurrencySelect';
import { QuickAdd } from '../features/QuickAdd';
import { AccountDialog } from './AccountsPage';
import { PlannedPayment } from '../features/PlannedPayment';
import type { PlannedExpense } from '../api/types';
import { addCalendarDays, addCalendarMonths, todayInTimezone, toZonedLocalInput } from '../utils/dateTime';
import { formatMoney } from '../utils/money';
import { useLanguage } from '../i18n';
import { budgetMonthWindow } from '../../shared/budgetMonth';

const periodStorageKey = 'spendime.dashboard.period';
const periods = [['day','Day'],['week','Week'],['month','Month'],['year','Year'],['total','Total']] as const;
type Period = (typeof periods)[number][0];
function savedPeriod(): Period {
  try {
    const value=localStorage.getItem(periodStorageKey);
    if(periods.some(([key])=>key===value)) return value as Period;
    if(value==='this-week') return 'week';
    if(value==='last-month'||value==='last-30-days'||value==='this-month') return 'month';
    if(value==='this-year') return 'year';
  } catch { /* Browser storage may be unavailable. */ }
  return 'month';
}
function addCalendarYears(date:string,years:number):string {
  const [year=0,month=1,day=1]=date.split('-').map(Number);
  const lastDay=new Date(Date.UTC(year+years,month,0)).getUTCDate();
  return `${year+years}-${String(month).padStart(2,'0')}-${String(Math.min(day,lastDay)).padStart(2,'0')}`;
}
export function dashboardWindow(period:Exclude<Period,'total'>,stepsBack:number,today:string,monthStartDay?:number) {
  if(period==='month' && monthStartDay !== undefined) {
    const {from,to}=budgetMonthWindow(today,monthStartDay,stepsBack);
    return {from,to};
  }
  let endExclusive=addCalendarDays(today,1);
  if(period==='year') {
    for(let step=0;step<stepsBack;step++) endExclusive=addCalendarYears(endExclusive,-1);
    return {from:addCalendarYears(endExclusive,-1),to:addCalendarDays(endExclusive,-1)};
  }
  const days=period==='day'?1:period==='week'?7:30;
  endExclusive=addCalendarDays(endExclusive,-days*stepsBack);
  return {from:addCalendarDays(endExclusive,-days),to:addCalendarDays(endExclusive,-1)};
}
// Six calendar months, ending today or with the last complete month of an earlier window.
export function sixMonthWindow(stepsBack:number,today:string) {
  const from=addCalendarMonths(today.slice(0,8)+'01',-5-6*stepsBack);
  return {from,to:stepsBack===0?today:addCalendarDays(addCalendarMonths(from,6),-1)};
}
// Move chosen dates by their own length without passing today.
export function shiftRange({from,to}:{from:string;to:string},steps:number,today:string) {
  const days=Math.round((Date.parse(to)-Date.parse(from))/86_400_000)+1;
  const end=addCalendarDays(to,days*steps);
  return {from:addCalendarDays(from,days*steps),to:steps>0&&end>today?today:end};
}
function formatDate(date:string,language:'en'|'bg',long=false) {
  const [year=0,month=1,day=1]=date.split('-').map(Number);
  return new Intl.DateTimeFormat(language==='bg'?'bg-BG':'en-US',{month:long?'long':'short',day:'numeric',year:'numeric',timeZone:'UTC'}).format(new Date(Date.UTC(year,month-1,day,12)));
}
function formatDateRange(from:string,to:string,language:'en'|'bg') {
  return new Intl.DateTimeFormat(language==='bg'?'bg-BG':'en-US', {
    day:'numeric',month:'short',year:'numeric',timeZone:'UTC',
  }).formatRange(new Date(`${from}T12:00:00Z`),new Date(`${to}T12:00:00Z`));
}

export default function DashboardPage() {
  const me = useMe();
  const {language,t}=useLanguage();
  const {experimental}=useInterface();
  const Home=experimental?ExperimentalHome:Overview;
  const [chosen,setChosen]=useState<{from:string;to:string}|'six'>();
  const [choosing,setChoosing]=useState(false);
  const [period,setPeriod] = useState(savedPeriod);
  const [stepsBack,setStepsBack] = useState(0);
  const periodScroller=useRef<HTMLDivElement>(null);
  const today=todayInTimezone(me.data?.timezone??'UTC');
  const earliest=useTransactions(new URLSearchParams('limit=1&sort=occurredAt&direction=asc'),period==='total');
  const custom=chosen==='six'?sixMonthWindow(stepsBack,today):chosen;
  const firstTransaction=earliest.data?.data[0];
  const firstDate=firstTransaction ? toZonedLocalInput(firstTransaction.occurredAt,me.data?.timezone??'UTC').slice(0,10) : null;
  const customMonth=!custom&&period==='month' && Boolean(me.data?.customMonthEnabled);
  const range=custom??(period==='total' ? {from:firstDate && firstDate<=today?firstDate:today,to:today} : dashboardWindow(period,stepsBack,today,customMonth ? me.data?.monthStartDay??1 : experimental && period==="month"?1:undefined));
  useEffect(()=>{try { localStorage.setItem(periodStorageKey,period); } catch {}},[period]);
  const [adding,setAdding] = useState(false);
  const [account,setAccount] = useState(false);
  const [paying, setPaying] = useState<PlannedExpense | null>(null);
  const dashboard=useDashboard(customMonth?'monthly':'custom',customMonth?range.from:undefined,range.from,range.to,Boolean(me.data) && (period!=='total'||earliest.isSuccess));
  useEffect(()=>{
    const scroller=periodScroller.current;
    const selected=scroller?.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
    if(scroller&&selected) scroller.scrollLeft=selected.offsetLeft-scroller.offsetLeft-(scroller.clientWidth-selected.clientWidth)/2;
  },[period,dashboard.isPending]);
  if(period==='total'&&earliest.isError)return <ErrorState error={earliest.error} retry={()=>earliest.refetch()}/>;
  if(dashboard.isPending)return <LoadingState label="Preparing your overview…"/>;
  if(dashboard.isError)return <ErrorState error={dashboard.error} retry={()=>dashboard.refetch()}/>;
  const data=dashboard.data;
  const currency=me.data?.baseCurrency||'EUR';
  // While the next period loads, keep the previous figures paired with their own dates.
  const shown=dashboard.isPlaceholderData?{from:data.bounds.startLocal.slice(0,10),to:addCalendarDays(data.bounds.endLocalExclusive.slice(0,10),-1)}:range;
  const cash=data.cashFlow.find(row=>row.currency===currency);
  const activeLabel=period==='total'&&(!firstDate||firstDate>today)?t('No transactions yet'):period==='day'?formatDate(range.to,language,true):formatDateRange(range.from,range.to,language);
  const setup = !me.data?.onboardingCompletedAt && <GettingStarted hasAccounts={data.accountBalances.length>0} onAccount={()=>setAccount(true)} onTransaction={()=>setAdding(true)}/>;
  const choosePeriod=(next:Period)=>{setChosen(undefined);setPeriod(next);setStepsBack(0);};
  const periodClass='min-h-11 min-w-[3.5rem] flex-1 whitespace-nowrap rounded-lg px-2 text-xs font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent sm:min-w-[4.8rem] sm:px-3 sm:text-sm';
  const periodButtons = <div ref={periodScroller} role="group" aria-label={t('Period')} className="dashboard-periods flex gap-1 overflow-x-auto rounded-xl bg-brand/[.045] p-1">
        {periods.map(([key,label])=><Fragment key={key}>
          {key==='year'&&experimental&&<button type="button" aria-pressed={chosen==='six'} className={periodClass} onClick={()=>{setChosen('six');setStepsBack(0);}}>{t('6 mo')}</button>}
          <button type="button" aria-pressed={!chosen&&period===key} onClick={()=>choosePeriod(key)} className={`${periodClass} ${!chosen&&period===key?'bg-brand text-white shadow-sm':'text-muted hover:bg-brand/[.07] hover:text-ink'}`}>{t(label)}</button>
        </Fragment>)}
      </div>;
  // Months can look ahead to scheduled payments. Other periods stop at today.
  const lookAhead=!chosen&&period==='month';
  const step=(change:number)=>{
    if(custom&&chosen!=='six') setChosen(shiftRange(custom,-change,today));
    else setStepsBack(value=>value+change);
  };
  const atEnd=chosen&&chosen!=='six'?chosen.to>=today:!lookAhead&&stepsBack===0;
  const canStep=Boolean(chosen)||period!=='total';
  const rangeLabel=custom?formatDateRange(custom.from,custom.to,language):activeLabel;
  const dates = <div className="mt-2 flex min-h-11 items-center justify-center gap-2">
        {canStep&&<Button variant="ghost" className="size-11 shrink-0 px-0" aria-label={t('Previous period')} onClick={()=>step(1)}><ChevronLeft className="size-5"/></Button>}
        {experimental
          ? <button type="button" className="ex-date" onClick={()=>setChoosing(true)}><CalendarDays aria-hidden="true"/><span aria-live="polite">{rangeLabel}</span></button>
          : <span aria-live="polite" className="min-w-0 flex-1 text-center text-sm font-semibold text-ink">{rangeLabel}</span>}
        {canStep&&<Button variant="ghost" className="size-11 shrink-0 px-0" aria-label={t('Next period')} disabled={atEnd} onClick={()=>step(-1)}><ChevronRight className="size-5"/></Button>}
      </div>;
  const allocation = data.allocatedIncome?.map(row => (
    <Card key={row.currency} className="mb-4">
      <h2 className="font-bold">{t('Income allocated to this period')} · {formatMoney(row.amount, row.currency)}</h2>
      <p className="mt-1 text-sm text-muted">{t('Includes regular income and monthly shares. Income and net cash flow above use actual payment dates.')}</p>
    </Card>
  ));
  const planned = Boolean(data.plannedExpenses?.length) && <Card className="mb-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-bold">{t('Scheduled transactions')}</h2>
      <Link to="/app/recurring" className="text-sm font-semibold underline">{t('Regular payments')}</Link>
    </div>
    <ul className="mt-2 space-y-2">
      {data.plannedExpenses?.map(expense => <li key={expense.id + expense.dueOn} className="flex flex-wrap items-center justify-between gap-3">
        <span>{expense.name} · {t(expense.kind ?? 'expense')} <small className="text-muted">{formatDate(expense.dueOn, language)}</small></span>
        <div className="flex flex-wrap items-center gap-2">
          <strong className="money-value">{formatMoney(expense.amount, expense.currency)}</strong>
          <Button type="button" variant="secondary" onClick={() => setPaying(expense)}>{expense.kind==='income'?t('Mark as received'):t('Mark as paid')}</Button>
        </div>
      </li>)}
    </ul>
  </Card>;
  const lending = Boolean(data.moneyLent?.length) && <Card className="mb-4 border-blue-200 bg-blue-50"><div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-bold">{t('Money owed to you')}</h2><p className="mt-1 text-xs text-muted">{t('Outstanding loans to other people. Separate from your available balance and spending.')}</p></div><Link to="/app/transactions?type=lending" className="text-sm font-semibold underline">{t('View money lent')}</Link></div><div className="mt-3 flex flex-wrap gap-4">{data.moneyLent?.map(item=><strong className="money-value" key={item.currency}>{formatMoney(item.outstandingAmount,item.currency)}</strong>)}</div></Card>;
  return <>
    {dashboard.isPlaceholderData && <p role="status" className="xp-busy sr-only">{t('Loading…')}</p>}
    <Home data={data} period={period} range={shown} currency={currency} setup={setup}
      lending={<>{allocation}{planned}{!experimental && lending}</>}
      periods={periodButtons} dates={<>{dates}
        {!experimental && <details className="text-center text-sm"><summary className="cursor-pointer py-3">{t('Custom dates')}</summary>
          <DateRangeForm range={range} onChoose={setChosen}/></details>}
        {customMonth && <Link className="xp-link" to="/app/settings">{t('Budget month · starts on day {day}', {day: me.data?.monthStartDay??1})}</Link>}</>}
      comparison={formatDateRange(data.comparisonBounds.startLocal, addCalendarDays(data.comparisonBounds.endLocalExclusive,-1), language)}
      addAccount={() => setAccount(true)} addTransaction={() => setAdding(true)} />
    <Modal open={choosing} title="Choose dates" onClose={()=>setChoosing(false)}><DateRangeForm range={range} onChoose={next=>{setChosen(next);setChoosing(false);}}/></Modal>
    <details className="mt-3 rounded-2xl border border-brand/10 bg-surface p-4 sm:mt-5 sm:p-5"><summary className="cursor-pointer font-semibold">{t("Assets, debts & other money movements · ")}{currency}</summary><div className="mobile-pair-grid mt-4 grid gap-3 text-sm sm:grid-cols-2"><p>{t("Things you own: ")}<strong>{formatMoney(data.assetSummary.find(row=>row.currency===currency)?.currentValue,currency)}</strong> <Link to="/app/assets" className="underline">{t("View assets")}</Link></p><p>{t("Money you owe: ")}<strong>{formatMoney(data.liabilitySummary.find(row=>row.currency===currency)?.outstandingBalance,currency)}</strong> <Link to="/app/liabilities" className="underline">{t("View debts")}</Link></p><p>{t("Asset purchases: ")}{formatMoney(cash?.assetPurchases,currency)}</p><p>{t("Asset sale proceeds: ")}{formatMoney(cash?.assetSaleProceeds,currency)}</p><p>{t("Loan repayments: ")}{formatMoney(cash?.liabilityPayments,currency)}</p><p>{t("Borrowed: ")}{formatMoney(cash?.liabilityDrawdowns,currency)}</p><p>{t("Cost spread over use days: ")}{formatMoney(data.utilityImpact.find(row=>row.currency===currency)?.utilityAdjustedCost,currency)}</p></div></details>
    {paying && <PlannedPayment expense={paying} timezone={data.bounds.timezone} onClose={() => setPaying(null)} />}
    {adding&&<QuickAdd open onClose={()=>setAdding(false)}/>}<AccountDialog value={null} open={account} onClose={()=>setAccount(false)}/>
  </>;
}


function GettingStarted({hasAccounts,onAccount,onTransaction}:{hasAccounts:boolean;onAccount:()=>void;onTransaction:()=>void}) {
  const { t } = useLanguage();

  const me=useMe(),save=useSavePreferences();
  const [currency,setCurrency]=useState(me.data?.baseCurrency??'EUR');
  const [saved,setSaved]=useState(false);
  return <Card className="mb-5 border-brand/20 bg-brand/[.035]"><h2 className="text-lg font-bold">{t("Make yourself at home")}</h2><p className="mt-1 text-sm text-muted">{t("Start with one account and one transaction. You can add the rest whenever you like.")}</p><ol className="mt-5 grid gap-5 md:grid-cols-3"><li><h3 className="mb-3 font-semibold">{t("1. Choose your main currency")}</h3><form className="grid gap-2" onSubmit={event=>{event.preventDefault();save.mutate({baseCurrency:currency},{onSuccess:()=>setSaved(true)});}}><Field label="Reporting currency"><CurrencySelect value={currency} onChange={value=>{setCurrency(value);setSaved(false);}}/></Field><Button variant="secondary" disabled={save.isPending}>{saved?t("Currency saved"):t("Save currency")}</Button></form></li><li><h3 className="mb-2 font-semibold">{t("2. Add your first account")}</h3><p className="mb-3 text-sm text-muted">{t("An account is where your money lives: a bank account, cash wallet or savings.")}</p><Button variant="secondary" onClick={onAccount}>{hasAccounts?t("Add another account"):t("Create account")}</Button></li><li><h3 className="mb-2 font-semibold">{t("3. Record a transaction")}</h3><p className="mb-3 text-sm text-muted">{t("Choose a category, such as Food, to understand what you spend on.")}</p><Button variant="secondary" disabled={!hasAccounts} onClick={onTransaction}>{t("Add transaction")}</Button></li></ol><FormError error={save.error}/><div className="mt-4 flex flex-wrap items-center justify-between gap-3">{me.data?.bankingEnabled?<Link to="/app/banking" className="text-sm font-semibold underline">{t("Or connect your bank")}</Link>:<span className="text-xs text-muted">{t("Your account currencies always stay separate.")}</span>}<Button variant="ghost" disabled={save.isPending} onClick={()=>save.mutate({completeOnboarding:true})}>{t("Finish setup for now")}</Button></div></Card>;
}

function DateRangeForm({range,onChoose}:{range:{from:string;to:string};onChoose:(range:{from:string;to:string})=>void}) {
  const {t}=useLanguage();
  const [from,setFrom]=useState(range.from);
  const [to,setTo]=useState(range.to);
  const invalid=Boolean(from&&to&&from>to);
  const submit=(event:FormEvent)=>{event.preventDefault();if(from&&to&&!invalid)onChoose({from,to});};
  return <form className="grid gap-4 text-left" onSubmit={submit}>
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="From date"><Input type="date" required value={from} onChange={event=>setFrom(event.target.value)}/></Field>
      <Field label="Through date" error={invalid?t('Start with the earlier date.'):undefined}><Input type="date" required value={to} onChange={event=>setTo(event.target.value)}/></Field>
    </div>
    <Button type="submit" disabled={invalid}>{t('Show period')}</Button>
  </form>;
}
