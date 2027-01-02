import './experimental.css';
import { useId, useState, type ComponentProps, type PointerEvent } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDownLeft, ArrowUpRight, CalendarDays, ChevronRight, TrendingUp, Wallet, X } from 'lucide-react';
import { useAccounts, useCategories, useTransactions } from './api/queries';
import type { DashboardData } from './api/types';
import { EntryIcon } from './components/EntryIcon';
import { SpendingDonut, SpendingTrend } from './components/SpendingCharts';
import { Modal } from './components/ui';
import { useLanguage, interfaceLocale } from './i18n';
import { Overview } from './newInterface/Overview';
import { decimal, units } from './utils/analytics';
import { categoryLabel } from './utils/categoryLabel';
import { decimalToChartNumber } from './utils/chartAdapter';
import { addCalendarDays, formatInTimezone, todayInTimezone, toZonedLocalInput, zonedInputToIso } from './utils/dateTime';
import { formatExactMoney, formatMoney } from './utils/money';

type Props = ComponentProps<typeof Overview>;
type Range = Props['range'];
type Point = { from: string; to: string; value: string; owed: string | undefined; chart: number };
const BALANCE = 0, SPENDING = 1;
const MONTHLY_FROM_DAYS = 90;

function monthEnd(date: string) {
  return new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)), 0)).toISOString().slice(0, 10);
}
function dayCount(from: string, to: string) {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;
}

// One point per hour on a single day, per day for shorter ranges and per month for longer ones.
export function chartPoints(data: DashboardData, currency: string, range: Range, metric: number, now = toZonedLocalInput(new Date().toISOString(), data.bounds.timezone)) {
  const today = now.slice(0, 10);
  const end = range.to < today ? range.to : today;
  const points: Point[] = [];
  const add = (from: string, to: string, value: string, owed?: string) =>
    points.push({ from, to, value, owed, chart: decimalToChartNumber(value) });
  const monthly = range.from <= end && dayCount(range.from, end) >= MONTHLY_FROM_DAYS;
  const next = (date: string) => addCalendarDays(monthly && monthEnd(date) < end ? monthEnd(date) : monthly ? end : date, 1);

  if (metric === BALANCE) {
    const balances = (data.trends.history ?? []).filter(row => row.currency === currency);
    const lent = (data.trends.lent ?? []).filter(row => row.currency === currency);
    let balance = -1, loan = -1;
    const read = (from: string, to: string, until: string) => {
      while (balances[balance + 1] && balances[balance + 1]!.day <= until) balance++;
      while (lent[loan + 1] && lent[loan + 1]!.day <= until) loan++;
      // Nothing is known before the first account was tracked.
      if (balance >= 0) add(from, to, balances[balance]!.balance, lent[loan]?.amount);
    };
    if (range.from === range.to) {
      const lastHour = range.from === today ? Number(now.slice(11, 13)) : 23;
      for (let hour = 0; hour <= lastHour && range.from <= today; hour++) {
        const at = range.from + 'T' + String(hour).padStart(2, '0');
        read(at, at, at);
      }
    } else for (let date = range.from; date <= end; date = next(date)) {
      const to = addCalendarDays(next(date), -1);
      read(date, to, to);
    }
    return points;
  }
  const amounts = metric === SPENDING
    ? data.trends.actualCashFlow.map(row => ({ ...row, amount: row.actualSpending }))
    : data.trends.utilityImpact.map(row => ({ ...row, amount: row.utilityAdjustedCost }));
  const byDay = new Map<string, bigint>();
  for (const row of amounts) if (row.currency === currency) {
    const day = row.bucketStartLocal.slice(0, 10);
    byDay.set(day, (byDay.get(day) ?? 0n) + units(row.amount));
  }
  for (let date = range.from; date <= end; date = next(date)) {
    const to = addCalendarDays(next(date), -1);
    let total = 0n;
    for (const [day, amount] of byDay) if (day >= date && day <= to) total += amount;
    add(date, to, decimal(total));
  }
  return points;
}

function pointLabel({ from, to }: Pick<Point, 'from' | 'to'>, long = true) {
  const format = new Intl.DateTimeFormat(interfaceLocale(), { day: 'numeric', month: long ? 'long' : 'short', ...(long ? { year: 'numeric' } : {}), timeZone: 'UTC' });
  const date = (value: string) => new Date(value.slice(0, 10) + 'T12:00:00Z');
  if (from.length > 10) return (long ? format.format(date(from)) + ' · ' : '') + from.slice(11, 13) + ':00';
  return from === to ? format.format(date(from)) : format.formatRange(date(from), date(to));
}

function History({ data, currency, range, periods, dates }: Props) {
  const { t } = useLanguage();
  const [metric, setMetric] = useState(BALANCE);
  const [index, setIndex] = useState<number>();
  const [exploring, setExploring] = useState(false);
  const points = chartPoints(data, currency, range, metric);
  const names = [t('Balance'), t('Spending'), t('Spread cost')];
  const bars = metric !== BALANCE;

  let low = points[0]!, high = points[0]!;
  for (const point of points) {
    if (point.chart < low.chart) low = point;
    if (point.chart > high.chart) high = point;
  }
  const bottom = points.length ? bars ? Math.min(0, low.chart) : low.chart : 0;
  const top = points.length ? bars ? Math.max(0, high.chart) : high.chart : 0;
  const x = (at: number) => bars ? (at + .5) * 100 / points.length : points.length === 1 ? 50 : at * 100 / (points.length - 1);
  const y = (value: number) => top === bottom ? bars ? 90 : 50 : 90 - 80 * (value - bottom) / (top - bottom);
  const line = points.map((point, at) => (at ? 'L' : 'M') + x(at) + ' ' + y(point.chart)).join(' ');

  const current = Math.min(index ?? points.length - 1, points.length - 1);
  const point = points[current];
  const reading = point && pointLabel(point) + ' · ' + formatExactMoney(point.value, currency);
  const hourly = range.from === range.to;
  const explanation = [
    hourly ? t('Balance at the end of each hour.') : points.some(item => item.from !== item.to) ? t('Balance at the end of each month.') : t('Balance at the end of each day.'),
    t('Spending after repayments'), t('Cost per day of use'),
  ][metric];
  const clear = () => setIndex(undefined);
  function select(event: PointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    const position = (event.clientX - box.left) / box.width;
    setIndex(Math.max(0, Math.min(points.length - 1, bars ? Math.floor(position * points.length) : Math.round(position * (points.length - 1)))));
  }
  function move(key: string) {
    const target = { ArrowLeft: current - 1, ArrowDown: current - 1, ArrowRight: current + 1, ArrowUp: current + 1, Home: 0, End: points.length - 1 }[key];
    if (target === undefined) return false;
    setIndex(Math.max(0, Math.min(points.length - 1, target)));
    return true;
  }

  return <>
    <div className="ex-metrics">{[TrendingUp, ArrowUpRight, CalendarDays].map((Icon, at) =>
      <button key={at} aria-pressed={metric === at} onClick={() => { setMetric(at); clear(); }}><Icon aria-hidden="true"/>{names[at]}</button>)}</div>
    {periods}{dates}
    {point && reading ? <>
      <div className="ex-plot" role="slider" tabIndex={0} aria-label={names[metric]} aria-valuemin={0} aria-valuemax={points.length - 1} aria-valuenow={current} aria-valuetext={reading}
        onPointerDown={event => { event.currentTarget.setPointerCapture(event.pointerId); select(event); }}
        onPointerMove={event => { if (event.pointerType === 'mouse' || event.currentTarget.hasPointerCapture(event.pointerId)) select(event); }}
        onPointerLeave={clear} onPointerUp={clear} onPointerCancel={clear} onBlur={clear}
        onKeyDown={event => { if (event.key === 'Escape') clear(); else if (move(event.key)) event.preventDefault(); }}>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {[10, 50, 90].map(at => <path key={at} d={`M0 ${at}H100`} stroke="#cfdbd6" strokeDasharray="3 4" vectorEffect="non-scaling-stroke"/>)}
          {bars ? points.map((item, at) => <rect key={item.from} x={x(at) - 38 / points.length} width={76 / points.length}
              y={Math.min(y(0), y(item.chart))} height={Math.abs(y(item.chart) - y(0))} fill={metric === SPENDING ? '#00796d' : '#7652a2'}/>)
            : <><path d={line + ' V100 H0Z'} fill="#dff3ea" opacity=".8"/><path d={line} fill="none" stroke="#00796d" strokeLinejoin="round" strokeWidth="2.6" vectorEffect="non-scaling-stroke"/></>}
        </svg>
        <span className="ex-axis" style={{ top: 0 }}>{formatMoney(bars && high.chart < 0 ? '0' : high.value, currency)}</span>
        {top !== bottom && <span className="ex-axis" style={{ bottom: 0 }}>{formatMoney(bars && low.chart > 0 ? '0' : low.value, currency)}</span>}
        {(index !== undefined || points.length === 1) && <i style={{ left: x(current) + '%', top: y(point.chart) + '%' }}/>}
      </div>
      <div className="ex-ends" aria-hidden="true"><span>{pointLabel({ from: points[0]!.from, to: points[0]!.from }, false)}</span>
        {points.length > 1 && <span>{pointLabel({ from: points.at(-1)!.to, to: points.at(-1)!.to }, false)}</span>}</div>
      <div className="ex-caption">{index === undefined
        ? <><span>{explanation}</span><button onClick={() => setExploring(true)}>{t('Explore')}</button></>
        : <><span>{pointLabel(point)}{point.owed && units(point.owed) !== 0n && <small>{t('Owed to you')} · {formatMoney(point.owed, currency)}</small>}</span><b>{formatExactMoney(point.value, currency)}</b></>}</div>
    </> : <p className="ex-empty">{range.from > todayInTimezone(data.bounds.timezone) ? t('This period has not started yet.') : t('No balance was recorded in this period.')}</p>}
    <Modal open={exploring} title="Values over time" onClose={() => setExploring(false)}>
      <p className="mb-2 text-sm text-muted">{names[metric]} · {currency}</p>
      <dl className="ex-values">{points.map(item => <div key={item.from}><dt>{pointLabel(item)}{item.owed && units(item.owed) !== 0n && <small>{t('Owed to you')} · {formatMoney(item.owed, currency)}</small>}</dt><dd>{formatExactMoney(item.value, currency)}</dd></div>)}</dl>
    </Modal>
  </>;
}

export function ExperimentalHome(props: Props) {
  const { data, range, setup, lending, period } = props;
  const { t } = useLanguage();
  const [choice, setChoice] = useState('');
  const currency = choice || props.currency;
  const [category, setCategory] = useState('');
  const categories = useCategories();
  const accounts = useAccounts();
  const activityTitle = useId();
  const cash = data.cashFlow.find(row => row.currency === currency);
  const timezone = data.bounds.timezone;
  const positions = [
    { title: t('Assets'), value: data.assetSummary.find(row => row.currency === currency)?.currentValue, path: 'assets', Icon: TrendingUp },
    { title: t('Owed to you'), value: data.moneyLent?.find(row => row.currency === currency)?.outstandingAmount, path: 'transactions?type=lending', Icon: ArrowDownLeft },
    { title: t('You owe'), value: data.liabilitySummary.find(row => row.currency === currency)?.outstandingBalance, path: 'liabilities', Icon: ArrowUpRight },
  ].filter(row => row.value && units(row.value) !== 0n);
  const currencies = [...new Set([props.currency, ...data.balanceTotals.map(row => row.currency)])].filter(item => item !== currency);
  const activity = (extra: Record<string, string> = {}) => '/app/transactions?' + new URLSearchParams({ ...range, currency, ...extra });
  const totals = [
    [t('Income'), cash?.actualIncome, 'income'], [t('Spending'), cash?.actualSpending, 'expense'], [t('Net cash flow'), cash?.ordinaryNetCashFlow, ''],
  ] as const;
  const recent = useTransactions(new URLSearchParams({
    currency, limit: '5', offset: '0', sort: 'occurredAt', direction: 'desc',
    from: zonedInputToIso(range.from + 'T00:00', timezone), to: zonedInputToIso(addCalendarDays(range.to, 1) + 'T00:00', timezone),
    ...(category === 'uncategorized' ? { uncategorized: 'true' } : category ? { categoryId: category } : {}),
  }));
  const selected = categories.data?.find(item => item.id === category);
  const categoryName = (id: string | null) => {
    const found = categories.data?.find(item => item.id === id);
    return found && categoryLabel(found, t);
  };
  const accountName = (id: string | null) => accounts.data?.find(item => item.id === id)?.name;

  return <><h1 className="sr-only">{t('Home')}</h1>{setup}<div className="ex-home">
    <div>
      <section className="ex-balance">
        <Link to="/app/accounts"><Wallet aria-hidden="true"/>{t('Account balance')} · {currency}<ChevronRight aria-hidden="true"/></Link>
        <strong>{formatMoney(data.balanceTotals.find(row => row.currency === currency)?.balance, currency)}</strong>
        {positions.map(({ title, value, path, Icon }) => <Link key={path} to={'/app/' + path}><Icon aria-hidden="true"/>{title}<b>{formatMoney(value, currency)}</b><ChevronRight aria-hidden="true"/></Link>)}
      </section>
      {currencies.length > 0 && <div className="ex-currencies">{currencies.map(item =>
        <button key={item} onClick={() => { setChoice(item); setCategory(''); }}>{item} · {formatMoney(data.balanceTotals.find(row => row.currency === item)?.balance, item)}<ChevronRight aria-hidden="true"/></button>)}</div>}
      <History {...props} key={currency} currency={currency}/>
      <div className="ex-totals">{totals.map(([name, value, type]) =>
        <Link key={name} to={activity(type ? { type } : {})}>{name}<b>{formatMoney(value, currency)}</b></Link>)}</div>
    </div>
    <div>
      <SpendingDonut key={currency} rows={data.spendingByCategory} currency={currency} category={category} onCategory={setCategory}/>
      <section aria-labelledby={activityTitle}>
        <div className="xp-section-title"><h2 id={activityTitle}>{t('Recent activity')}</h2><Link to={activity(category ? { category } : {})}>{t('View all')}</Link></div>
        {category && <button className="ex-chip" onClick={() => setCategory('')} aria-label={t('Show all categories')}>{selected ? categoryLabel(selected, t) : t('Uncategorized')}<X aria-hidden="true"/></button>}
        {recent.isError ? <button className="xp-link" onClick={() => recent.refetch()}>{t('Retry')}</button>
          : recent.isPending || recent.isPlaceholderData ? <p role="status" className="ex-empty">{t('Loading…')}</p>
          : recent.data.data.length ? recent.data.data.map(row => {
            const incoming = Boolean(row.destinationAccountId && !row.sourceAccountId);
            const entryCategory = categories.data?.find(item => item.id === row.categoryId);
            return <Link className="ex-row" key={row.id} to={activity({ ...(category ? { category } : {}), entry: row.id })}>
              <EntryIcon item={row} category={entryCategory}/>
              <span><b translate="no">{row.isLending ? t('Money lent to {name}', { name: row.loanBorrower ?? '' }) : row.description || row.merchant || categoryName(row.categoryId) || t(row.kind.replaceAll('_', ' '))}</b>
                <small>{[formatInTimezone(row.occurredAt, timezone, { dateStyle: undefined, timeStyle: undefined, day: 'numeric', month: 'short' }),
                  row.kind === 'transfer' ? accountName(row.sourceAccountId) + ' → ' + accountName(row.destinationAccountId) : accountName(row.sourceAccountId ?? row.destinationAccountId),
                  categoryName(row.categoryId), row.bankSynced && t('Bank synced')].filter(Boolean).join(' · ')}</small></span>
              <b className={incoming ? 'ex-in' : undefined}>{(row.kind === 'transfer' ? '↔ ' : incoming ? '+' : '−') + formatMoney(row.amount, row.currency)}</b>
            </Link>;
          }) : <div className="ex-empty"><p>{t('No transactions in this period.')}</p><button className="xp-link" onClick={props.addTransaction}>{t('Add transaction')}</button></div>}
      </section>
    </div>
  </div>{lending}
    <details><summary>{t('Period details')} · {currency}</summary>{period !== 'total' && <p>{t('Compared with')} {props.comparison}</p>}<SpendingTrend data={data} currency={currency} period={period}/></details>
  </>;
}
