import { ArrowDownLeft, ArrowRight, ArrowUpRight, ArrowLeftRight, WalletCards } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { DashboardData } from '../api/types';
import { SpendingDonut, SpendingTrend } from '../components/SpendingCharts';
import { Card } from '../components/ui';
import { useLanguage } from '../i18n';
import { spendingChange } from '../utils/analytics';
import { formatInTimezone } from '../utils/dateTime';
import { formatMoney } from '../utils/money';

type Props = {
  data: DashboardData;
  currency: string;
  period: 'day' | 'week' | 'month' | 'year' | 'total';
  range: { from: string; to: string };
  periods: ReactNode;
  dates: ReactNode;
  comparison: string;
  setup: ReactNode;
  lending: ReactNode;
  addAccount: () => void;
  addTransaction: () => void;
};

export function Overview({ data, currency, period, range, periods, dates, comparison, setup, lending, addAccount, addTransaction }: Props) {
  const { t } = useLanguage();
  const cash = data.cashFlow.find(row => row.currency === currency);
  const previous = data.previousCashFlow.find(row => row.currency === currency);
  const balance = data.balanceTotals.find(row => row.currency === currency);
  const other = data.balanceTotals.filter(row => row.currency !== currency);
  const activity = '/app/transactions?' + new URLSearchParams(range);
  const metrics = [
    { name: t('Spending'), amount: cash?.actualSpending, detail: period === 'total' ? t('All recorded spending') : spendingChange(cash?.actualSpending ?? '0', previous?.actualSpending ?? '0') },
    { name: t('Income'), amount: cash?.actualIncome, detail: period === 'total' ? t('All recorded income') : t('Previous period: {amount}', { amount: formatMoney(previous?.actualIncome,currency) }) },
    { name: t('Net cash flow'), amount: cash?.ordinaryNetCashFlow, detail: t('Money in minus money out, on their actual dates') },
  ];
  return <>
    <header className="xp-overview-title"><h1>{t('Overview')}</h1>{periods}</header>
    {setup}
    <section className="xp-summary">
      <Link to="/app/accounts" className="xp-balance">
        <span><WalletCards />{t('Total account balance · ')}{currency}<ArrowRight /></span>
        <strong className="money-value">{formatMoney(balance?.balance,currency)}</strong>
        <small>{t('Current recorded balances, including any negative balances.')}</small>
        {other.map(row => <span key={row.currency}>{row.currency} · {formatMoney(row.balance,row.currency)}</span>)}
      </Link>
      <div className="xp-flow">
        <div className="xp-range">{dates}</div>
        <dl>{metrics.map(metric => <div key={metric.name}>
          <dt>{metric.name}</dt><dd className="money-value" data-long-value={formatMoney(metric.amount,currency).length > 10 || undefined}>{formatMoney(metric.amount,currency)}</dd>
        </div>)}</dl>
        <details>
          <summary>{currency} · {data.bounds.timezone} · {t('Period details')}</summary>
          {period !== 'total' && <p>{t('Compared with')} {comparison}</p>}
          {metrics.map(metric => <p key={metric.name}><b>{metric.name}</b> · {metric.detail}</p>)}
          <p>{t('Transfers and opening balances are excluded. Assets, loans and repayments are tracked separately from everyday income and spending.')}</p>
        </details>
      </div>
    </section>
    {lending}
    <div className="xp-insights">
      <SpendingTrend data={data} currency={currency} period={period} />
      <Card>
        <div className="xp-section-title"><h2>{t('Recent activity')}</h2><Link to={activity}>{t('View all')}<ArrowRight/></Link></div>
        <p className="text-xs text-muted">{t('All currencies · selected period')}</p>
        {data.recentTransactions.length ? <ul className="xp-lines">{data.recentTransactions.map(row => {
          const incoming = ['income','refund','reimbursement','liability_drawdown','asset_sale'].includes(row.kind);
          const Icon = row.kind === 'transfer' ? ArrowLeftRight : incoming ? ArrowDownLeft : ArrowUpRight;
          return <li key={row.id}><Link to={activity + '&entry=' + encodeURIComponent(row.id)}>
            <Icon className={incoming ? 'xp-in' : row.kind === 'transfer' ? 'xp-move' : 'xp-out'}/>
            <span><b translate="no">{row.title}</b><small>{t(row.kind.replaceAll('_',' '))} · {formatInTimezone(row.occurredAt, data.bounds.timezone)}</small></span>
            <strong className="money-value">{formatMoney(row.amount,row.currency)}</strong>
          </Link></li>;
        })}</ul> : <div className="py-5 text-sm text-muted">
          <p>{t('No transactions in this period. Record your first expense to see where your money goes.')}</p>
          <button className="xp-link" onClick={addTransaction}>{t('Add transaction')}</button>
        </div>}
      </Card>
      <SpendingDonut rows={data.spendingByCategory} currency={currency} />
      <Card>
        <div className="xp-section-title"><h2>{t('Your accounts')}</h2><button onClick={addAccount}>{t('Add account')}</button></div>
        {data.accountBalances.length ? <ul className="xp-lines">{data.accountBalances.map(row => <li key={row.accountId}>
          <Link to={'/app/transactions?account=' + encodeURIComponent(row.accountId)}>
            <WalletCards className="xp-move"/><span><b translate="no">{row.name}</b><small>{row.currency}</small></span>
            <strong className="money-value">{formatMoney(row.currentBalance,row.currency)}</strong>
          </Link>
        </li>)}</ul> : <p className="py-5 text-sm text-muted">{t('Add a bank, cash or savings account to start tracking your money.')}</p>}
        <Link className="xp-link" to="/app/accounts">{t('View accounts →')}</Link>
      </Card>
    </div>
  </>;
}
