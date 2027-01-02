import { SpreadIncome } from './SpreadIncome';
import { LendingFields } from './LendingFields';
import { RepaymentDetails } from './RepaymentDetails';
import { categoryLabel } from '../utils/categoryLabel';
import { ArrowDownLeft, ArrowRightLeft, ArrowUpRight, CalendarDays, ChevronDown, Clock3, HandCoins, LayoutGrid, PackageOpen, RotateCcw, Undo2 } from 'lucide-react';
import { type FormEvent, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useAccounts, useAssets, useCategories, useCreateTransaction, useEvents, useLiabilities, useMe } from '../api/queries';
import type { Transaction, TransactionCreateInput, TransactionKind } from '../api/types';
import { Button, ErrorState, Field, FormError, Input, Modal, Select } from '../components/ui';
import { units,decimal } from '../utils/analytics';
import { formatExactMoney } from '../utils/money';
import { useLanguage } from '../i18n';
import { browserTimezone, localInputNow, zonedInputToIso } from '../utils/dateTime';
import { DEFAULT_TIMEZONE } from '../../shared/timezone';

const modes: Array<{ value: TransactionKind | 'amortized' | 'lending'; label: string; icon: typeof ArrowUpRight }> = [
  { value: 'expense', label: 'Expense', icon: ArrowUpRight }, { value: 'income', label: 'Income', icon: ArrowDownLeft },
  { value: 'reimbursement', label: 'Paid back', icon: Undo2 },
  { value: 'lending', label: 'Money lent', icon: ArrowUpRight },
  { value: 'refund', label: 'Refund', icon: ArrowDownLeft },
  { value: 'amortized', label: 'Spread cost', icon: CalendarDays }, { value: 'transfer', label: 'Transfer', icon: ArrowRightLeft },
  { value: 'asset_purchase', label: 'Asset buy', icon: PackageOpen }, { value: 'liability_payment', label: 'Debt payment', icon: Clock3 },
];

export function QuickAdd({ open, onClose, reimbursing, onSaved }: { onSaved?: () => void; open: boolean; onClose: () => void; reimbursing?: Transaction }) {
  const {t}=useLanguage();
  const accounts = useAccounts(false);
  const categories = useCategories(false);
  const assets = useAssets(false);
  const liabilities = useLiabilities(false);
  const me = useMe();
  const timezone = me.data?.timezone ?? browserTimezone() ?? DEFAULT_TIMEZONE;
  const mutation = useCreateTransaction();
  const [mode, setMode] = useState<(typeof modes)[number]['value']>(reimbursing ? 'reimbursement' : 'expense');
  const common = ['expense', 'income', 'transfer'];
  const advancedId = useId();
  const moreButton = useRef<HTMLButtonElement>(null);
  const [moreTypes, setMoreTypes] = useState(false);
  const entryIcon = (item: (typeof modes)[number]) =>
    item.value === 'lending' ? HandCoins : item.value === 'refund' ? RotateCcw : item.icon;
  const advanced = !common.includes(mode) ? modes.find(item => item.value === mode) : undefined;
  const MoreIcon = advanced ? entryIcon(advanced) : LayoutGrid;
  const canLinkEvent = ['expense', 'amortized', 'refund'].includes(mode);
  const events = useEvents(open && canLinkEvent);
  const [eventId, setEventId] = useState('');
  const [invalidShares, setInvalidRepayment] = useState(true);
  const [amount, setAmount] = useState('');
  const [borrower, setBorrower] = useState('');
  const [dueOn, setDueOn] = useState<string | null>(null);
  const [source, setSource] = useState('');
  const [destination, setDestination] = useState(accounts.data?.some(item => item.id === reimbursing?.sourceAccountId && !item.isArchived) ? reimbursing?.sourceAccountId ?? '' : '');
  const [category, setCategory] = useState(reimbursing?.categoryId ?? '');
  const [shares, setShares] = useState<Array<{expenseId:string;amount:string}>>([]);
  const [original, setOriginal] = useState(reimbursing?.id ?? '');
  const [asset, setAsset] = useState('');
  const [liability, setLiability] = useState('');
  const [when, setWhen] = useState(() => localInputNow(timezone));
  const [description, setDescription] = useState(reimbursing?.description ?? reimbursing?.merchant ?? '');
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update); };
  }, []);
  const [mixed,setMixed]=useState(false);
  const [incomeMonths, setIncomeMonths] = useState<number | null>(null);
  const [days, setDays] = useState('365');
  const activeAccounts = accounts.data?.filter(item => !item.isArchived && (!reimbursing || item.currency===reimbursing.currency)) ?? [];
  const capacity=units(reimbursing?.repaymentCapacity??reimbursing?.netExpenseAmount??reimbursing?.amount??'0');
  const received=/^\d{1,15}([.,]\d{1,4})?$/.test(amount)?units(amount.replace(',','.')):0n;
  const invalidRepayment=reimbursing ? received<=0n || received>capacity || !activeAccounts.some(a=>a.id===destination) : invalidShares;
  useEffect(()=>{
    if(!reimbursing||!accounts.data)return;
    const preferred=accounts.data.find(a=>!a.isArchived&&a.id===reimbursing.sourceAccountId);
    if(preferred)setDestination(preferred.id);
  },[reimbursing,accounts.data]);
  useEffect(() => {
    if (!open || accounts.data?.length !== 1) return;
    const only = accounts.data[0]!;
    if (only.isArchived) return;
    if (['income', 'refund', 'reimbursement'].includes(mode)) setDestination(only.id);
    else if (mode !== 'transfer') setSource(only.id);
  }, [accounts.data, mode, open]);
  const currency = activeAccounts.find((item) => item.id === (['income','refund','reimbursement'].includes(mode) ? destination : source))?.currency ?? me.data?.baseCurrency ?? 'EUR';
  const needsSource = ['expense', 'amortized', 'lending', 'transfer', 'asset_purchase', 'liability_payment'].includes(mode);
  const needsDestination = ['income', 'refund', 'reimbursement', 'transfer'].includes(mode);
  const categoryOptions = useMemo(() => categories.data?.filter((item) => !item.isArchived && (item.kind === 'both' || item.kind === (mode === 'income' ? 'income' : 'expense'))) ?? [], [categories.data, mode]);
  useEffect(() => {
    // A type switch must not submit an invisible, incompatible category selection.
    if (categories.data && category && !categoryOptions.some(item => item.id === category)) setCategory('');
  }, [categories.data, categoryOptions, category]);
  useEffect(() => { if (open) { setIncomeMonths(null); setWhen(localInputNow(timezone)); mutation.reset(); } }, [open, timezone]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (mutation.isPending || (mode === 'reimbursement' && invalidRepayment)) return;
    const kind: TransactionKind = ['amortized','lending'].includes(mode) ? 'expense' : mode as TransactionKind;
    const start = when.slice(0, 10);
    const endDate = new Date(`${start}T12:00:00Z`);
    endDate.setUTCDate(endDate.getUTCDate() + Math.max(1, parseInt(days || '1', 10)) - 1);
    const payload: TransactionCreateInput = {
      kind, ...(mode === 'income' && incomeMonths != null ? {incomeMonths} : {}), isLending:mode==='lending',loanBorrower:mode==='lending'?borrower:null,loanDueOn:mode==='lending'?dueOn:null,
      originalTransactionId: mode === 'reimbursement' ? original || null : null,
      ...(mode==='reimbursement' && shares.length && mixed ? {remainderIsIncome:true}:{}),
      reimbursementAllocations: mode === 'reimbursement' ? shares : [],
      method: mode === 'amortized' ? 'amortized' : 'standard',
      sourceAccountId: needsSource ? source || null : null,
      destinationAccountId: needsDestination ? destination || null : null,
      categoryId: ['expense', 'income', 'refund', 'reimbursement', 'amortized', 'asset_purchase', 'liability_payment'].includes(mode) ? category || null : null,
      assetId: mode === 'asset_purchase' ? asset || null : null,
      liabilityId: mode === 'liability_payment' ? liability || null : null,
      recurringRuleId: null,
      amount,
      currency,
      occurredAt: zonedInputToIso(when, timezone),
      description: description || null,
      merchant: null,
      amortizationStart: mode === 'amortized' ? start : null,
      amortizationEnd: mode === 'amortized' ? endDate.toISOString().slice(0, 10) : null,
      ...(canLinkEvent && eventId ? { eventId } : {}),
    };
    mutation.mutate(payload, { onSuccess: () => { setAmount(''); setDescription(''); setEventId(''); onSaved?.(); onClose(); } });
  };
  const invalidTransfer = mode === 'transfer' && source !== '' && destination !== '' && (source === destination || activeAccounts.find(a=>a.id===destination)?.currency !== currency);

  return <Modal open={open} onClose={onClose} closeDisabled={mutation.isPending} title={reimbursing?'Someone paid me back':'Quick add'}>
    <form className="grid gap-5" onSubmit={submit}>
      {!reimbursing && <div className="xp-entry" role="group" aria-label={t('Entry type')}>
        {common.map(value => {
          const item = modes.find(option => option.value === value)!;
          return <button key={value} type="button" aria-pressed={mode === value} disabled={mutation.isPending}
            onClick={() => { setMode(item.value); setMoreTypes(false); }}><item.icon aria-hidden="true"/>{t(item.label)}</button>;
        })}
        <button type="button" className="xp-more-types" aria-expanded={moreTypes} aria-controls={advancedId}
          ref={moreButton} data-selected={Boolean(advanced)} disabled={mutation.isPending} onClick={() => setMoreTypes(!moreTypes)}>
          <MoreIcon aria-hidden="true"/>
          {advanced ? t(advanced.label) : t('More entry types')}<ChevronDown aria-hidden="true"/>
        </button>
        <div id={advancedId} className="xp-advanced" hidden={!moreTypes}>
          {modes.filter(item => !common.includes(item.value)).map(item => {
            const Icon = entryIcon(item);
            return <button key={item.value} type="button" aria-pressed={mode === item.value} disabled={mutation.isPending}
              onClick={() => { setMode(item.value); setMoreTypes(false); moreButton.current?.focus({preventScroll:true}); }}>
              <Icon aria-hidden="true"/>{t(item.label)}
            </button>;
          })}
        </div>
      </div>}
      {reimbursing && <p className="font-semibold"><span translate="no">{reimbursing.loanBorrower||reimbursing.description||reimbursing.merchant||t('Expense')}</span> · {formatExactMoney(reimbursing.amount,reimbursing.currency)}</p>}
      {!reimbursing && mode === 'reimbursement' && <div className="rounded-2xl border border-teal-200 bg-teal-50 p-4 text-sm text-teal-950"><p className="font-semibold">{t('Paid for everyone? Record their share here.')}</p><p className="mt-1">{t('Money paid back reduces your spending, without counting as income. Paid €100 and received €80 back? Your spending is €20.')}</p><p className="mt-2 text-xs">{t('Choose the payment you covered. Only your share remains as spending on that expense.')}</p></div>}
      {accounts.isPending && <p role="status" className="text-sm text-muted">{t("Loading accounts…")}</p>}
      {accounts.isError && <ErrorState error={accounts.error} retry={() => accounts.refetch()} />}
      {categories.isError && mode !== "transfer" && <ErrorState error={categories.error} retry={() => categories.refetch()} />}
      {mode === "asset_purchase" && assets.isError && <ErrorState error={assets.error} retry={() => assets.refetch()} />}
      {mode === "liability_payment" && liabilities.isError && <ErrorState error={liabilities.error} retry={() => liabilities.refetch()} />}
      {mode === 'lending' && <LendingFields borrower={borrower} dueOn={dueOn} onChange={(name,date)=>{setBorrower(name);setDueOn(date);}}/>}
      <Field label="Amount"><div className="relative"><Input className="money-value h-14 pr-16 text-2xl font-bold tracking-tight sm:h-16 sm:text-3xl" inputMode="decimal" pattern="\d+([.,]\d{1,4})?" placeholder="0.00" value={amount} onChange={(event) => setAmount(event.target.value)} required /><span className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 rounded-lg bg-brand/[.06] px-2 py-1 text-xs font-bold text-muted">{currency}</span></div></Field>
      {needsSource && <Field label={mode === 'transfer' ? 'From account' : 'Pay from'}><Select disabled={accounts.isPending || (accounts.isError && !accounts.data)} value={source} onChange={(event) => setSource(event.target.value)} required><option value="">{t("Choose account")}</option>{activeAccounts.map((account) => <option translate="no" key={account.id} value={account.id}>{account.name} · {account.currency}</option>)}</Select></Field>}
      {needsDestination && <Field label={mode === 'transfer' ? 'To account' : 'Receive into'} error={invalidTransfer ? 'Choose different accounts with the same currency.' : undefined}><Select disabled={accounts.isPending || (accounts.isError && !accounts.data)} value={destination} onChange={(event) => setDestination(event.target.value)} required><option value="">{t("Choose account")}</option>{activeAccounts.map((account) => <option translate="no" key={account.id} value={account.id}>{account.name} · {account.currency}</option>)}</Select></Field>}
      {reimbursing && <p role="status">{received>capacity?t('Maximum: {amount}',{amount:formatExactMoney(decimal(capacity),reimbursing.currency)}):reimbursing.isLending?t('Still owed to you')+' · '+formatExactMoney(decimal(capacity-received),reimbursing.currency):t('Your share after this repayment: {amount}',{amount:formatExactMoney(decimal(capacity-received),reimbursing.currency)})}</p>}
      {!reimbursing && mode === 'reimbursement' && <RepaymentDetails mixed={mixed} setMixed={setMixed} original={original} shares={shares} amount={amount} currency={currency} initialExpense={reimbursing} onValidityChange={setInvalidRepayment} onChange={(id, items, inherited) => { setOriginal(id ?? ""); setShares(items); if (inherited !== undefined) setCategory(inherited ?? ""); }} />}
      {mode === 'asset_purchase' && <Field label="Asset"><Select disabled={assets.isPending || (assets.isError && !assets.data)} value={asset} onChange={(event) => setAsset(event.target.value)} required><option value="">{t("Choose asset")}</option>{assets.data?.filter((item) => item.currency === currency && !item.isArchived).map((item) => <option translate="no" key={item.id} value={item.id}>{item.name}</option>)}</Select></Field>}
      {mode==='liability_payment' && <p>{t('This reduces outstanding principal. Record interest separately.')}</p>}
      {mode === 'asset_purchase' && <p>{t('The estimated value increases by the purchase amount.')}</p>}
      {mode === 'liability_payment' && <Field label="Liability"><Select disabled={liabilities.isPending || (liabilities.isError && !liabilities.data)} value={liability} onChange={(event) => setLiability(event.target.value)} required><option value="">{t("Choose liability")}</option>{liabilities.data?.filter((item) => item.currency === currency && item.status === 'active').map((item) => <option translate="no" key={item.id} value={item.id}>{item.name}</option>)}</Select></Field>}
      {['expense', 'income', 'refund', 'amortized', 'asset_purchase', 'liability_payment'].includes(mode) && <Field label="Category" hint={undefined}><Select disabled={categories.isPending || (categories.isError && !categories.data)} value={category} onChange={(event) => setCategory(event.target.value)}><option value="">{t("Uncategorized")}</option>{categoryOptions.map((item) => <option translate="no" key={item.id} value={item.id}>{categoryLabel(item,t)}</option>)}</Select></Field>}
      {mode === 'income' && <SpreadIncome months={incomeMonths} onChange={setIncomeMonths} />}
      {mode === 'amortized' && <div className="rounded-2xl border border-amber-200/60 bg-amber-50/80 p-4 shadow-sm"><Field label="Expected use (days)" hint="Your balance and spending include the full price today. The daily cost is also spread over the days you use it."><Input type="number" inputMode="numeric" min="1" max="36500" value={days} onChange={(event) => setDays(event.target.value)} required /></Field></div>}
      {canLinkEvent && events.isError && <ErrorState error={events.error} retry={() => events.refetch()}/>}
      {canLinkEvent && events.data && events.data.length > 0 && <Field label="Event" hint="Optional">
        <Select value={eventId} onChange={event => setEventId(event.target.value)} disabled={mutation.isPending}>
          <option value="">{t('No event')}</option>
          {events.data.map(item => <option key={item.id} value={item.id} translate="no">{item.name}</option>)}
        </Select>
      </Field>}
      <Field label={`${t('Date & time')} · ${timezone}`}><Input type="datetime-local" value={when} onChange={(event) => setWhen(event.target.value)} required /></Field>
      <Field label="Note" hint="Optional"><Input value={description} maxLength={2000} onChange={(event) => setDescription(event.target.value)} placeholder="What was this for?" /></Field>
      {accounts.isSuccess && activeAccounts.length === 0 && <p className="rounded-2xl border border-amber-200/60 bg-amber-50 p-3 text-sm text-amber-900">{t('Create a money account before adding an entry.')}</p>}
      <FormError error={mutation.error} />
      <div className="modal-actions"><Button type="button" variant="secondary" className="flex-1" disabled={mutation.isPending} onClick={onClose}>{t("Cancel")}</Button><Button type="submit" className="flex-1" loading={mutation.isPending} disabled={!online || activeAccounts.length === 0 || invalidTransfer || (mode === 'reimbursement' && invalidRepayment)}>{!online ? t("Offline") : t("Save entry")}</Button></div>
    </form>
  </Modal>;
}
