import { useInterface } from '../newInterface/Interface';
import { EntryIcon } from '../components/EntryIcon';
import { ExpenseLinkPicker } from '../features/ExpenseLinkPicker';
import { useLinkRefund } from '../api/queries';
import { decimal,units } from '../utils/analytics';
import { SpreadIncome } from '../features/SpreadIncome';
import { BankDirectionDialog } from '../features/BankDirectionDialog';
import { CategoryPicker } from '../newInterface/CategoryPicker';
import { LendingFields } from '../features/LendingFields';
import { ApplyRepayment, ReceivedPaymentPicker } from '../features/ReceivedPaymentPicker';
import { RepaymentDetails } from '../features/RepaymentDetails';
import { categoryLabel } from '../utils/categoryLabel';
import { QuickAdd } from '../features/QuickAdd';
import { TransactionGroupDialog } from '../features/TransactionGroupDialog';
import { BulkAssignmentDialog } from '../features/BulkAssignmentDialog';
import { ArrowDownLeft, ArrowRightLeft, ArrowUpRight, ChevronDown, Pencil, ReceiptText, Search, SlidersHorizontal, Tag, Trash2, Undo2, X } from 'lucide-react';
import { Fragment, useEffect, useId, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useLocation } from 'react-router-dom';
import { apiRequest, jsonBody } from '../api/client';
import { keys, useAccounts, useCategories, useMe, useTransactions, useUpdateTransaction, useVoidTransaction } from '../api/queries';
import type { Account, ApiEnvelope, Category, PaymentScheduleInput, Transaction, TransactionInput, TransactionMethod } from '../api/types';
import { Badge, Button, Card, EmptyState, ErrorState, Field, FormError, Input, LoadingState, Modal, PageHeader, Select } from '../components/ui';
import { addCalendarDays, addCalendarMonths, formatCalendarDate, formatInTimezone, toZonedLocalInput, zonedInputToIso } from '../utils/dateTime';
import { decimalSign, formatExactMoney, formatMoney, moneyInputValue } from '../utils/money';
import { useLanguage } from '../i18n';
import { canAssignCategory, canAssignSpendingGroup, MAX_BULK_TRANSACTIONS, transactionCategoryKind } from '../../shared/transactionAssignment';

export default function TransactionsPage() {
  return <ActivityRoute />;
}

function ActivityRoute() {
  const { search } = useLocation();
  return <Ledger key={search} search={search}/>;
}

function filterDate(date: string | null) {
  if (!date || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(date)) return '';
  const value = new Date(date + 'T12:00:00Z');
  return Number.isFinite(value.getTime()) && value.toISOString().startsWith(date) ? date : '';
}

function Ledger({ search }: { search: string }) {
  const initial = new URLSearchParams(search);

  const {t}=useLanguage();
  const {experimental}=useInterface();
  const [recordNew,setRecordNew]=useState(false);
  const [currency,setCurrency]=useState(initial.get("currency")??"");
  const [adding, setAdding] = useState(false);
  const [markReceived, setMarkReceived] = useState(false);
  const [reimbursing, setReimbursing] = useState<Transaction | undefined>();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtersId = useId();
  const [page, setPage] = useState(0);
  const [editing, setEditing] = useState<Transaction | null>(null);
  const [assigning, setAssigning] = useState<{ group: 'project' | 'event'; transaction: Transaction } | null>(null);
  const [selection, setSelection] = useState<Map<string, Transaction> | null>(null);
  const [bulkAction, setBulkAction] = useState<'event' | 'category' | null>(null);
  const [categorizing, setCategorizing] = useState<Transaction | null>(null);
  const [text, setText] = useState('');
  const [term, setTerm] = useState('');
  const [updatedCount, setUpdatedCount] = useState(0);
  const [kind, setKind] = useState(() => ['expense','income','lending'].includes(initial.get('type')??'')?initial.get('type')!:''); const [account, setAccount] = useState(initial.get('account') ?? '');
  const [category, setCategory] = useState(initial.get('category') ?? '');
  const uncategorized = category === 'uncategorized';
  useEffect(() => {
    if (text.trim() === term) return;
    const timeout = window.setTimeout(() => setTerm(text.trim()), 200);
    return () => window.clearTimeout(timeout);
  }, [text, term]);
  const [from, setFrom] = useState(filterDate(initial.get('from')));
  const [to, setTo] = useState(filterDate(initial.get('to'))); const [sort, setSort] = useState('occurredAt');
  const me = useMe(); const accounts = useAccounts(); const categories = useCategories(); const voidTx = useVoidTransaction();
  const timezone = me.data?.timezone ?? 'UTC';
  const byDay = experimental && sort === 'occurredAt';
  const params = useMemo(() => new URLSearchParams({
    ...(currency?{currency}:{}), limit: '25', offset: String(page * 25), sort, direction: 'desc',
    ...(kind === 'lending' ? {kind:'expense',lending:'true'} : kind ? { kind } : {}), ...(account ? { accountId: account } : {}), ...(uncategorized ? { uncategorized: 'true' } : category ? { categoryId: category } : {}),
    ...(term ? { search: term } : {}),
    ...(from ? { from: zonedInputToIso(`${from}T00:00`, timezone) } : {}),
    ...(to ? { to: zonedInputToIso(`${addCalendarDays(to, 1)}T00:00`, timezone) } : {}),
    ...(byDay ? { dayTotals: 'true' } : {}),
  }), [page, currency, kind, account, category, from, to, sort, timezone, term, uncategorized, byDay]);
  const query = useTransactions(params);
  const refreshing = query.isPlaceholderData || text.trim() !== term;
  useEffect(() => {
    // Categorizing the last item on a later page can remove that page.
    if (page > 0 && !refreshing && query.isSuccess && query.data.data.length === 0) setPage(page - 1);
  }, [page, refreshing, query.isSuccess, query.data]);
  const selected = selection ? [...selection.values()] : [];
  const pageItems = query.isPlaceholderData ? [] : query.data?.data.filter(canAssignCategory) ?? [];
  const pageSelected = pageItems.length > 0 && pageItems.every(item => selection?.has(item.id));
  const limitReached = selected.length >= MAX_BULK_TRANSACTIONS;
  const wouldExceedLimit = !pageSelected &&
    selected.length + pageItems.filter(item => !selection?.has(item.id)).length > MAX_BULK_TRANSACTIONS;
  const canAssignEvent = selected.length > 0 && selected.every(canAssignSpendingGroup);
  const updateSelection = (items: Transaction[], checked: boolean) => {
    setSelection(current => {
      if (!current) return current;
      const next = new Map(current);
      for (const item of items) {
        if (checked) next.set(item.id, item);
        else next.delete(item.id);
      }
      return next.size <= MAX_BULK_TRANSACTIONS ? next : current;
    });
  };
  const clearSelection = () => setSelection(current => current ? new Map() : null);
  const filterCount = [kind, account, category, from, to, currency].filter(Boolean).length;
  const resetFilters = () => { setCurrency(""); setUpdatedCount(0); setText(''); setTerm(''); setKind(''); setAccount(''); setCategory(''); setFrom(''); setTo(''); setSort('occurredAt'); setPage(0); clearSelection(); };
  const changeFilter = (setter: (value: string) => void, value: string) => {
    setter(value); setPage(0); clearSelection();
    setUpdatedCount(0);
  };
  const filter = (setter: (value: string) => void) => (event: ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    changeFilter(setter, event.target.value);
  const filtered = filterCount > 0 || Boolean(term);
  const showSummary = filterCount > (uncategorized ? 1 : 0) || sort !== 'occurredAt';
  const allDone = uncategorized && filterCount === 1 && !term;
  const selectButton = <Button variant={experimental ? 'ghost' : 'secondary'} onClick={() => { setSelection(new Map()); setUpdatedCount(0); }}>{experimental ? t('Select') : t('Select transactions')}</Button>;
  const currentCategory = categories.data?.find(row => row.id === category);
  const fields = <>
      <Field label="Type"><Select aria-label="Filter by type" value={kind} onChange={filter(setKind)}><option value="">{t("All transaction types")}</option><option value="expense">{t("Expenses")}</option><option value="lending">{t("Money lent")}</option><option value="refund">{t("Refunds")}</option><option value="reimbursement">{t("Money paid back")}</option><option value="income">{t("Income")}</option><option value="transfer">{t("Transfers")}</option><option value="asset_purchase">{t("Asset purchases")}</option><option value="liability_payment">{t("Liability payments")}</option></Select></Field>
      <Field label="Account"><Select aria-label="Filter by account" value={account} onChange={filter(setAccount)}><option value="">{t("All accounts")}</option>{accounts.data?.map((item) => <option translate="no" key={item.id} value={item.id}>{item.name}</option>)}</Select></Field>
      <Field label="Category"><Select aria-label="Filter by category" value={category} onChange={filter(setCategory)}><option value="">{t("All categories")}</option>{<option value="uncategorized">{t('Uncategorized')}</option>}{categories.data?.map((item) => <option translate="no" key={item.id} value={item.id}>{categoryLabel(item,t)}</option>)}</Select></Field>
      <Field label="From date"><Input className="min-w-0 max-w-full" type="date" max={to || undefined} value={from} onChange={filter(setFrom)} /></Field>
      <Field label="Through date"><Input className="min-w-0 max-w-full" type="date" min={from || undefined} value={to} onChange={filter(setTo)} /></Field>
      <Field label="Sort by"><Select aria-label="Sort transactions" value={sort} onChange={filter(setSort)}><option value="occurredAt">{t("Newest occurrence")}</option><option value="createdAt">{t("Recently added")}</option><option value="amount">{t("Largest amount")}</option></Select></Field>
  </>;
  return <>
    {<>
      <PageHeader title={experimental ? 'Activity' : 'Transactions'} action={!selection && pageItems.length > 0 && selectButton}/>
      <div className="xp-activity-tools">
      <div className="xp-filter">
        <div role="group" aria-label={t('Filter by type')}>
          {Object.entries({ '': t('All'), expense: t('Expenses'), income: t('Income'), transfer: t('Transfers') }).map(([value,label]) =>
            <button type="button" key={value} aria-pressed={kind===value} onClick={() => changeFilter(setKind, value)}>{label}</button>)}
        </div>
        <button aria-controls={filtersId} aria-expanded={filtersOpen} onClick={() => setFiltersOpen(!filtersOpen)}>
          <SlidersHorizontal /><span className="xp-filter-label">{t('Filters')}</span>{filterCount > 0 && ' (' + filterCount + ')'}
        </button>
      </div>
      <div className="xp-search">
        <div>
          <Search aria-hidden="true"/>
          <input type="search" enterKeyHint="search" aria-label={t('Search transactions')} placeholder={t('Search')}
            maxLength={120} value={text} onChange={filter(setText)}
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                setTerm(text.trim());
                event.currentTarget.blur();
              }
            }}/>
          {text && <button aria-label={t('Clear search')} onClick={() => {changeFilter(setText, ''); setTerm('');}}><X/></button>}
        </div>
        <button type="button" aria-pressed={uncategorized}
          onClick={() => changeFilter(setCategory, uncategorized ? '' : 'uncategorized')}>
          <Tag aria-hidden="true"/>{t('Uncategorized')}
        </button>
      </div>
      </div>
      {showSummary && <div className="xp-applied">
        <span>{[
          account && accounts.data?.find(row => row.id === account)?.name,
          currentCategory && categoryLabel(currentCategory,t),
          currency, from && t('From date') + ' ' + formatCalendarDate(from), to && t('Through date') + ' ' + formatCalendarDate(to),
          kind && t(kind === 'lending' ? 'Money lent' : kind.replaceAll('_',' ')),
          sort === 'amount' ? t('Largest amount') : sort === 'createdAt' ? t('Recently added') : '',
        ].filter(Boolean).join(' · ')}</span>
        <button onClick={resetFilters}>{t('Clear filters')}</button>
      </div>}
      <div id={filtersId} hidden={!filtersOpen} className="xp-fields">
        {fields}
        <Button className="sm:hidden" onClick={() => setFiltersOpen(false)}>{t('Show results')}</Button>
      </div>
    </>}
    {updatedCount > 0 && <p role="status" className="mb-3 text-sm font-medium text-brand">{t('{count} updated', { count: updatedCount })}</p>}
    {(selection) && <div className="mb-3" role="group" aria-label={t('Transaction selection')}>
      {selection ? <Card className="grid gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span aria-live="polite" className="text-sm font-semibold">{t('{count} selected', { count: selected.length })}</span>
          <Button variant="ghost" onClick={() => setSelection(null)}>Cancel selection</Button>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" disabled={pageItems.length === 0 || wouldExceedLimit}
            onClick={() => updateSelection(pageItems, !pageSelected)}>{pageSelected ? 'Deselect page' : 'Select page'}</Button>
          <Button variant="ghost" disabled={selected.length === 0} onClick={clearSelection}>Clear selection</Button>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button disabled={!canAssignEvent} onClick={() => setBulkAction('event')}>Assign to event</Button>
          <Button variant="secondary" disabled={selected.length === 0} onClick={() => setBulkAction('category')}>Set category</Button>
        </div>
        {selected.length > 0 && !canAssignEvent && <p className="text-xs text-muted">{t('Events accept expenses and separately recorded refunds.')}</p>}
        {(limitReached || wouldExceedLimit) && <p className="text-xs text-muted">{t('Select up to {count} transactions at a time.', { count: MAX_BULK_TRANSACTIONS })}</p>}
      </Card> : selectButton}
    </div>}
    {query.isPending || refreshing ? <LoadingState /> : query.isError ? <ErrorState error={query.error} retry={() => query.refetch()} /> : query.data.data.length === 0 ? filtered ?
      <EmptyState icon={<Tag/>} title={allDone ? t('All transactions are categorized') : t('No matching transactions.')}
        description={allDone ? t('There are no entries waiting for a category.') : t('Try another search or clear the filters.')}
        action={!showSummary && <Button variant="secondary" onClick={resetFilters}>{t('Clear filters')}</Button>}/> :
      <EmptyState icon={<ReceiptText />} title="No transactions yet" description="Record an expense or income with Add transaction. Try clearing filters if you expected to see existing entries." /> : <>
      <div className={byDay ? 'xp-ledger ex-days' : 'xp-ledger'} aria-busy={query.isPlaceholderData || undefined}>{query.data.data.map((transaction, index, rows) => {
        const day = toZonedLocalInput(transaction.occurredAt, timezone).slice(0, 10);
        const first = byDay && (index === 0 || toZonedLocalInput(rows[index - 1]!.occurredAt, timezone).slice(0, 10) !== day);
        return <Fragment key={transaction.id}>
        {first && <h2 className="ex-day"><span>{formatCalendarDate(day)}</span>
          <span>{query.data.meta.days?.filter(total => total.day === day).map(total => formatMoney(total.amount, total.currency)).join(' · ')}</span></h2>}
        <div key={transaction.id} className={selection ? 'grid grid-cols-[2.75rem_minmax(0,1fr)] items-center' : undefined}>
          {selection && <label className="grid size-11 cursor-pointer place-items-center">
            <input type="checkbox" className="size-4 accent-brand"
              aria-label={t('Select transaction {name}', { name: transaction.description || transaction.merchant || formatMoney(transaction.amount, transaction.currency) })}
              checked={selection.has(transaction.id)}
              disabled={query.isPlaceholderData || !canAssignCategory(transaction) || (limitReached && !selection.has(transaction.id))}
              onChange={event => updateSelection([transaction], event.target.checked)} />
          </label>}
          <TransactionRow item={transaction} initiallyOpen={initial.get('entry') === transaction.id} timezone={timezone} selectionMode={selection !== null}
            accounts={accounts.data ?? []} categories={categories.data ?? []}
            banking={!!me.data?.bankingEnabled} hideDate={byDay}
            onReimburse={() => {
              if (transaction.kind === 'income') { setMarkReceived(true); setEditing(transaction); }
              else { setRecordNew(false);setReimbursing(transaction); setAdding(true); }
            }}
            onCategorize={() => setCategorizing(transaction)}
            onEdit={() => setEditing(transaction)}
            onProject={() => setAssigning({ group: 'project', transaction })}
            onEvent={() => setAssigning({ group: 'event', transaction })}
            onVoid={() => { if (confirm(transaction.transferGroupId?t('Reverse both transfer legs and any linked fee?'):transaction.bankSynced?t('Reverse this entry and ignore this bank movement on future syncs?'):t('Delete and fully reverse this transaction? Its audit record will be preserved.'))) voidTx.mutate(transaction.id); }} />
        </div></Fragment>;
      })}</div>
      <div className="mt-4 flex items-center justify-between"><Button variant="secondary" disabled={page === 0 || query.isPlaceholderData} onClick={() => setPage((value) => value - 1)}>{t("Previous")}</Button><span className="text-xs text-muted">{t('{count} total', {count: query.data.meta.total})}</span><Button variant="secondary" disabled={query.isPlaceholderData || (page + 1) * 25 >= query.data.meta.total} onClick={() => setPage((value) => value + 1)}>{t("Next")}</Button></div>
    </>}
    {adding && reimbursing && !recordNew && <ReceivedPaymentPicker onNew={()=>setRecordNew(true)} expense={reimbursing} onClose={()=>{setAdding(false);setReimbursing(undefined);}} onSelect={item=>{setAdding(false);setMarkReceived(true);setEditing(item);}}/>}
    {adding && (!reimbursing||recordNew) && <QuickAdd open reimbursing={reimbursing} onClose={()=>{setAdding(false);setReimbursing(undefined);}}/>}
    <FormError error={voidTx.error}/>
    {assigning && <TransactionGroupDialog {...assigning} onClose={() => setAssigning(null)} />}
    {categorizing && <CategoryPicker item={categorizing} close={() => setCategorizing(null)}
      saved={() => { setCategorizing(null); setUpdatedCount(1); }}/>}
    {bulkAction && <BulkAssignmentDialog action={bulkAction} transactions={selected} onClose={() => setBulkAction(null)}
      onSaved={count => { setBulkAction(null); setSelection(null); setPage(0); setUpdatedCount(count); }} />}
    <TransactionDialog linkedExpense={reimbursing} markReceived={markReceived} transaction={editing} accounts={accounts.data ?? []} categories={categories.data ?? []} timezone={timezone} onClose={() => {setEditing(null);setMarkReceived(false);setReimbursing(undefined);}} />
  </>;
}

export function TransactionRow({ item, banking, timezone, accounts, categories, onEdit, onVoid, onReimburse, onProject, onEvent, onCategorize, hideDate = false, initiallyOpen = false, selectionMode = false }: {
  item: Transaction; banking?: boolean; timezone: string; accounts: Array<{ id: string; name: string }>;
  categories: Array<Pick<Category, 'id' | 'name'> & Partial<Category>>; hideDate?: boolean;
  onReimburse?: () => void; onProject?: () => void; onEvent?: () => void; onEdit?: () => void; onVoid: () => void;
  selectionMode?: boolean; initiallyOpen?: boolean; onCategorize?: () => void;
}) {
  const {t}=useLanguage();
  const { experimental } = useInterface();
  const transfer = item.kind === 'transfer'; const income = !transfer && !item.sourceAccountId && Boolean(item.destinationAccountId); const icon = transfer ? <ArrowRightLeft /> : income ? <ArrowDownLeft /> : <ArrowUpRight />;
  const accountName = (id: string | null) => accounts.find((entry) => entry.id === id)?.name;
  const category = categories.find((entry) => entry.id === item.categoryId);
  const categoryName = category ? categoryLabel(category,t) : undefined;
  const canAssign = canAssignSpendingGroup(item);
  const title = item.isLending ? t('Money lent to {name}', {name:item.loanBorrower ?? ''}) : item.description || item.merchant || categoryName || t(item.kind.replaceAll('_', ' '));
  // Experimental shows what moved, so the rows add up to each day's total.
  const personalCost = experimental && item.kind === 'expense' && !item.isLending && item.netExpenseAmount && units(item.netExpenseAmount) !== units(item.amount);
  const amount = experimental ? item.amount : item.isLending ? item.outstandingAmount ?? item.amount : item.kind === 'expense' ? item.netExpenseAmount ?? item.amount : item.amount;
  const sign = income ? '+' : transfer ? '↔' : item.isLending && !experimental ? '' : '−';
  const moment = item.bankOccurredOn ? hideDate ? '' : experimental ? formatCalendarDate(item.bankOccurredOn) : item.bankOccurredOn
    : formatInTimezone(item.occurredAt, timezone, hideDate ? { dateStyle: undefined } : {});
  const place = transfer ? `${accountName(item.sourceAccountId)} → ${accountName(item.destinationAccountId)}` : accountName(item.sourceAccountId || item.destinationAccountId);
  const [expanded, setExpanded] = useState(initiallyOpen);
  const actionId = useId();
  useEffect(() => {
    if (initiallyOpen) document.getElementById(actionId)?.scrollIntoView?.({block:'center', behavior:'instant'});
  }, [actionId, initiallyOpen]);
  const actions = !selectionMode && !item.voidedAt && <div id={actionId} className="mt-1 flex flex-wrap justify-end gap-1">
      {canAssign && onEvent && <Button type="button" variant="ghost" className="px-2 py-1 text-xs" onClick={onEvent}>
        {t(item.eventId ? 'Change event' : 'Assign to event')}
      </Button>}
      {canAssign && onProject &&
        <Button type="button" variant="ghost" className="px-2 py-1 text-xs" onClick={onProject}>
          {t(item.projectId ? 'Change project' : 'Assign to project')}
        </Button>}{!item.recurringDueOn && !item.transferGroupId && (item.kind==='income' || (item.kind==='expense' && decimalSign(item.repaymentCapacity ?? item.netExpenseAmount ?? item.amount)>0)) && onReimburse && <button onClick={onReimburse} className="control-press inline-flex min-h-11 items-center gap-1 rounded-lg px-1.5 text-xs font-semibold text-brand hover:bg-brand/[.06] focus-visible:ring-2 focus-visible:ring-accent"><Undo2 className="size-3" />{t(item.isLending ? 'Link repayment' : 'Someone paid me back')}</button>}<button disabled={!onEdit} aria-label={t('Edit transaction')} onClick={onEdit} className="control-press inline-flex min-h-11 items-center gap-1 rounded-lg px-1.5 text-xs text-muted outline-none hover:bg-brand/[.06] hover:text-ink focus-visible:ring-2 focus-visible:ring-accent active:scale-95"><Pencil className="size-3" />{t('Edit')}</button><button aria-label={t('Delete and reverse transaction')} onClick={onVoid} className="control-press inline-flex min-h-11 items-center gap-1 rounded-lg px-1.5 text-xs text-muted outline-none hover:bg-rose-50 hover:text-rose-800 focus-visible:ring-2 focus-visible:ring-accent active:scale-95"><Trash2 className="size-3" />{t('Delete')}</button></div>;
  return <Card className={`transaction-row card-lift grid grid-cols-[auto_minmax(0,1fr)] items-center gap-2.5 p-3 sm:flex sm:gap-3 sm:p-4 ${item.voidedAt ? 'opacity-50' : ''}`}>{experimental ? <EntryIcon item={item} category={category as Category | undefined}/> : <span className={`grid size-11 shrink-0 place-items-center rounded-2xl ring-1 ring-inset ring-black/[.035] ${transfer ? 'bg-blue-50 text-blue-800' : income ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-800'}`}>{icon}</span>}<div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-1.5"><p className="break-words font-semibold capitalize">{title}</p>{!experimental && categoryName && title !== categoryName && <Badge><span>{categoryName}</span></Badge>}{!item.categoryId && canAssignCategory(item) && (
        onCategorize && !selectionMode ?
          <button type="button" className="xp-categorize" aria-haspopup="dialog" aria-label={t('Set category for {name}', {name:title})}
            onClick={onCategorize}><Tag aria-hidden="true"/>{t('Set category')}</button>
          : <Badge>{t('Uncategorized')}</Badge>
      )}{!experimental&&item.bankSynced&&<Badge tone="info">{t("Bank synced")}</Badge>}{item.projectName && <Badge><span translate="no">{item.projectName}</span></Badge>}
      {item.eventId && item.eventName && <Link to={`/app/events?event=${item.eventId}`} translate="no"
        className="max-w-full break-words rounded-full bg-teal-50 px-2.5 py-1 text-xs font-semibold text-teal-800 hover:underline focus-visible:ring-2 focus-visible:ring-accent">
        {item.eventName}
      </Link>}{item.incomeMonths && <Badge tone="warning">{t('Spread income')} · {item.incomeMonths} {t('Months')}</Badge>}{item.method === 'amortized' && <Badge tone="warning">{t("Spread cost")}</Badge>}{item.method === 'recurring' && <Badge tone="info">{t("Regular payment")}</Badge>}{!experimental && transfer && <Badge tone="info">{t("Transfer")}</Badge>}{item.remainderIsIncome && <Badge>{t('Income')} · {formatExactMoney(decimal(units(item.amount)-(item.reimbursementAllocations??[]).reduce((sum,share)=>sum+units(share.amount),0n)),item.currency)}</Badge>}{item.kind==='reimbursement' && decimalSign(item.availableRepayment)>0 && <Badge tone="warning">{t('Left to allocate: {amount}',{amount:formatExactMoney(item.availableRepayment!,item.currency)})}</Badge>}{(item.reimbursementAllocations?.length ?? 0)>1 && <Badge>{t('Covers {count} expenses',{count:item.reimbursementAllocations?.length ?? 0})}</Badge>}{item.isLending && <Badge tone="info">{t(Number(item.outstandingAmount ?? item.amount) === 0 ? 'Fully repaid' : Number(item.reimbursedAmount ?? '0') > 0 ? 'Partly repaid' : 'Awaiting repayment')}</Badge>}{item.kind==='reimbursement'&&<Badge tone="positive">{t("Paid back")}</Badge>}{item.kind==='refund'&&<Badge tone="positive">{t("Refund")}</Badge>}{item.voidedAt && <Badge>{t("Reversed")}</Badge>}</div><p className="mt-0.5 break-words text-xs text-muted">{[place, experimental && title !== categoryName && categoryName, experimental && item.bankSynced && t('Bank synced'), moment].filter(Boolean).join(' · ')}</p>{item.dailyImpact && <p className="mt-0.5 text-xs font-medium text-violet-800">{t('Utility:')} {formatMoney(item.dailyImpact, item.currency)}/{t('day')}</p>}</div><div className="transaction-amount col-span-2 min-w-0 text-right sm:shrink-0"><p className={`money-value font-bold ${experimental && income ? 'ex-in' : ''}`}>{sign}{formatMoney(amount, item.currency)}</p>{personalCost && <p className="mt-1 text-xs text-muted">{t('Your share: {amount}', { amount: formatMoney(item.netExpenseAmount, item.currency) })}</p>}{item.isLending && <p className="mt-1 text-xs font-semibold text-blue-800">{t('Still owed to you')}{experimental && ' · ' + formatMoney(item.outstandingAmount ?? item.amount, item.currency)}{item.loanDueOn ? ` · ${t('Expected back by')} ${item.loanDueOn}` : ''}</p>}{!experimental && item.kind === 'expense' && item.reimbursedAmount && !/^0(?:\.0+)?$/.test(item.reimbursedAmount) && <p className="mt-1 text-xs text-muted">{t('Paid {paid} · received back {returned}', { paid: formatMoney(item.amount, item.currency), returned: formatMoney(item.reimbursedAmount, item.currency) })}</p>}{item.originalTransactionId && <p className="mt-1 text-xs text-muted">{t('For: {expense}', { expense: item.originalTransactionTitle ?? t('Expense') })}</p>}</div>{!selectionMode && !item.voidedAt && <button className="xp-expand"
      aria-label={t('Actions for {name}', {name:title})} aria-expanded={expanded} aria-controls={expanded ? actionId : undefined}
      onClick={() => setExpanded(!expanded)}><ChevronDown/></button>}
    {expanded && actions}
    {expanded&&banking&&item.bankSynced&&!item.transferGroupId&&['expense','income'].includes(item.kind)&&<BankTransferPairing item={item}/>} </Card>;
}

type PairCandidate = { id:string; ledgerId:string; direction:'debit'|'credit'; amount:string; currency:string; occurredOn:string; merchant:string|null; accountName:string };
function BankTransferPairing({item}:{item:Transaction}) {
  const { t } = useLanguage();

  const qc=useQueryClient();
  const [other,setOther]=useState('');
  const candidates=useQuery({queryKey:['banking','transfers'],queryFn:async()=>(await apiRequest<ApiEnvelope<PairCandidate[]>>('/api/banking/transfers/candidates')).data,retry:false});
  const current=candidates.data?.find(row=>row.ledgerId===item.id);
  const debit=current?.direction==='debit'?current.id:other;
  const credit=current?.direction==='credit'?current.id:other;
  const sent=candidates.data?.find(item=>item.id===debit);
  const received=candidates.data?.find(item=>item.id===credit);
  const difference=sent && received && sent.currency===received.currency ? units(sent.amount)-units(received.amount):0n;
  const [confirmed,setConfirmed]=useState('');
  const feeKey=debit+credit+String(difference);
  const pair=useMutation({mutationFn:()=>apiRequest('/api/banking/transfers/pair',{method:'POST',...jsonBody({debitId:debit,creditId:credit,...(difference>0n?{fee:decimal(difference)}:{})})}),onSuccess:async()=>{setOther('');await Promise.all([qc.invalidateQueries({queryKey:['banking']}),qc.invalidateQueries({queryKey:keys.transactions}),qc.invalidateQueries({queryKey:keys.accounts}),qc.invalidateQueries({queryKey:keys.dashboard}),qc.invalidateQueries({queryKey:keys.projects}),qc.invalidateQueries({queryKey:keys.events})]);}});
  if(candidates.isError)return <Button onClick={()=>candidates.refetch()}>{t('Retry')}</Button>;
  if(!current||!candidates.data)return null;
  return <details className="col-span-full w-full"><summary className="xp-link cursor-pointer">{t("Between your accounts?")}</summary><div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2"><Field label="Money sent"><Select disabled={current.direction==="debit"} value={debit} onChange={event=>setOther(event.target.value)}><option value="">{t("Money sent")}</option>{candidates.data.filter(item=>item.direction==='debit').map(item=><option translate="no" key={item.id} value={item.id}>{item.occurredOn} · {item.accountName} · {formatMoney(item.amount,item.currency)}{item.merchant?` · ${item.merchant}`:''}</option>)}</Select></Field><Field label="Money received"><Select disabled={current.direction==="credit"} value={credit} onChange={event=>setOther(event.target.value)}><option value="">{t("Money received")}</option>{candidates.data.filter(item=>item.direction==='credit').map(item=><option translate="no" key={item.id} value={item.id}>{item.occurredOn} · {item.accountName} · {formatMoney(item.amount,item.currency)}{item.merchant?` · ${item.merchant}`:''}</option>)}</Select></Field></div>{sent && received && sent.currency!==received.currency && <p className="mt-3 text-sm text-muted">{t('Different currencies. Both original amounts stay as the banks reported them.')}</p>}{difference>0n && sent && <label className="mt-3 block"><input type="checkbox" checked={confirmed===feeKey} onChange={event=>setConfirmed(event.target.checked?feeKey:'')}/> {t('Record transfer fee of {amount}',{amount:formatExactMoney(decimal(difference),sent.currency)})}</label>}
    {difference<0n && <p>{t('The credit exceeds the debit. Check the selected transfers.')}</p>}
    <Button className="mt-3" disabled={!debit||!credit||pair.isPending||difference<0n||(difference>0n&&confirmed!==feeKey)} onClick={()=>pair.mutate()}>{t("Pair transfer")}</Button><FormError error={pair.error}/></details>;
}

export function TransactionDialog({ linkedExpense, markReceived = false, transaction, accounts, categories, timezone, onClose }: { linkedExpense?: Transaction | undefined; markReceived?: boolean; transaction: Transaction | null; accounts: Account[]; categories: Category[]; timezone: string; onClose: () => void }) {
  const {t}=useLanguage();
  const refund=useLinkRefund(transaction?.id ?? '');
  const [linkRefund,setLinkRefund]=useState(false);
  const [purchase,setPurchase]=useState('');
  const [invalidRefund,setInvalidRefund]=useState(true);
  const update = useUpdateTransaction(transaction?.id ?? '');
  const [form, setForm] = useState<TransactionInput | null>(null);
  const [when, setWhen] = useState('');
  const [invalidRepayment, setInvalidRepayment] = useState(true);
  const [schedule, setSchedule] = useState<PaymentScheduleInput | null>(null);
  const [correctingDirection, setCorrectingDirection] = useState(false);
  useEffect(() => {
    setCorrectingDirection(false);
    setLinkRefund(false); setPurchase(''); refund.reset();
    if (!transaction) return;
    setForm({
      remainderIsIncome: transaction.remainderIsIncome ?? false,
      incomeMonths: markReceived ? null : transaction.incomeMonths ?? null,
      isLending: transaction.isLending ?? false, loanBorrower: transaction.loanBorrower ?? null, loanDueOn: transaction.loanDueOn ?? null,
      kind: markReceived ? 'reimbursement' : transaction.kind, method: markReceived ? 'standard' : transaction.method, originalTransactionId: linkedExpense?.id ?? transaction.originalTransactionId ?? null, reimbursementAllocations: transaction.reimbursementAllocations ?? [],
      sourceAccountId: transaction.sourceAccountId, destinationAccountId: transaction.destinationAccountId,
      categoryId: markReceived ? linkedExpense?.categoryId ?? null : transaction.categoryId, assetId: transaction.assetId,
      liabilityId: transaction.liabilityId, recurringRuleId: transaction.recurringRuleId,
      amount: moneyInputValue(transaction.amount), currency: transaction.currency, occurredAt: transaction.occurredAt,
      description: transaction.description, merchant: transaction.merchant,
      amortizationStart: transaction.amortizationStart, amortizationEnd: transaction.amortizationEnd,
    });
    const localWhen = transaction.bankOccurredOn ? `${transaction.bankOccurredOn}T12:00` : toZonedLocalInput(transaction.occurredAt, timezone);
    setWhen(localWhen);
    const date = localWhen.slice(0, 10);
    setSchedule({ name: transaction.description || transaction.merchant || t('Regular payment'), intervalCount: 1,
      intervalUnit: 'month', startsOn: date, nextDueOn: addCalendarMonths(date, 1), endsOn: null });
    update.reset();
  }, [transaction, timezone, linkedExpense, markReceived]);
  if (transaction && linkedExpense && markReceived) {
    return <ApplyRepayment key={transaction.id} expense={linkedExpense} receipt={transaction} onClose={onClose} />;
  }
  if (!transaction || !form) return null;
  if (linkRefund) return <Modal open title="Link refund" onClose={onClose} closeDisabled={refund.isPending}>
    <ExpenseLinkPicker value={purchase} amount={transaction.amount} currency={transaction.currency} onChange={id=>setPurchase(id)} onValidityChange={setInvalidRefund}/>
    <FormError error={refund.error}/>
    <div className="modal-actions"><Button type="button" variant="secondary" onClick={()=>setLinkRefund(false)}>{t('Cancel')}</Button>
    <Button disabled={!purchase||invalidRefund} loading={refund.isPending} onClick={()=>refund.mutate({expenseId:purchase},{onSuccess:onClose})}>{t('Link refund')}</Button></div>
  </Modal>;
  if (correctingDirection) return <BankDirectionDialog transaction={transaction}
    onBack={() => setCorrectingDirection(false)} onClose={onClose} />;

  const hasSource = ['expense', 'transfer', 'asset_purchase', 'liability_payment'].includes(form.kind) ||
    (form.kind === 'adjustment' && transaction.sourceAccountId !== null);
  const hasDestination = ['income', 'refund', 'reimbursement', 'transfer', 'asset_sale', 'liability_drawdown'].includes(form.kind) ||
    (form.kind === 'adjustment' && transaction.destinationAccountId !== null);
  const accountOptions = accounts.filter((item) => item.currency === form.currency &&
    (!item.isArchived || item.id === transaction.sourceAccountId || item.id === transaction.destinationAccountId));
  const categoryKind = transactionCategoryKind(form.kind, hasDestination);
  const categoryOptions = categories.filter((item) =>
    (!item.isArchived || item.id === transaction.categoryId) &&
    (item.kind === 'both' || item.kind === categoryKind));
  const invalidTransfer = form.kind === 'transfer' && (!form.sourceAccountId || !form.destinationAccountId || form.sourceAccountId === form.destinationAccountId);
  const newRegularPayment = form.method === 'recurring' && !transaction.recurringRuleId;
  const invalidDates = form.method === 'amortized' && (!form.amortizationStart || !form.amortizationEnd || form.amortizationEnd < form.amortizationStart);
  const invalidSchedule = newRegularPayment && (!schedule?.name.trim() || !schedule.nextDueOn || schedule.nextDueOn <= when.slice(0, 10));
  const changeMethod = (method: TransactionMethod) => {
    const date = when.slice(0, 10);
    setForm({ ...form, isLending: false, loanBorrower: null, loanDueOn: null, kind: transaction.kind === 'expense' ? 'expense' : form.kind, method,
      destinationAccountId: transaction.kind === 'expense' ? null : form.destinationAccountId,
      categoryId: form.kind === 'transfer' ? transaction.categoryId : form.categoryId,
      recurringRuleId: method === 'recurring' ? transaction.recurringRuleId : null,
      amortizationStart: method === 'amortized' ? form.amortizationStart || date : null,
      amortizationEnd: method === 'amortized' ? form.amortizationEnd || addCalendarDays(date, 29) : null });
  };
  const changeExpenseType = (value: string) => {
    if (value === 'lending') { setForm({ ...form, kind:'expense', method:'standard', isLending:true, loanBorrower:form.loanBorrower ?? '', loanDueOn:form.loanDueOn ?? null, destinationAccountId:null,categoryId:null,assetId:null,liabilityId:null,recurringRuleId:null,amortizationStart:null,amortizationEnd:null }); return; }
    if (value !== 'transfer') { changeMethod(value as TransactionMethod); return; }
    setForm({ ...form, kind: 'transfer', method: 'standard', destinationAccountId: null, isLending:false, loanBorrower:null, loanDueOn:null,
      categoryId: null, assetId: null, liabilityId: null, recurringRuleId: null,
      amortizationStart: null, amortizationEnd: null });
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (invalidTransfer || invalidDates || invalidSchedule || (form.kind === 'reimbursement' && invalidRepayment)) return;
    const originalWhen = transaction.bankOccurredOn ? `${transaction.bankOccurredOn}T12:00` : toZonedLocalInput(transaction.occurredAt, timezone);
    update.mutate({ ...form, remainderIsIncome:Boolean(form.kind==='reimbursement' && form.reimbursementAllocations?.length && form.remainderIsIncome), occurredAt: when === originalWhen ? transaction.occurredAt : zonedInputToIso(when, timezone),
      ...(newRegularPayment && schedule ? { paymentSchedule: { ...schedule, startsOn: when.slice(0, 10) } } : {}),
    }, { onSuccess: onClose });
  };

  return <Modal open closeDisabled={update.isPending} title="Edit transaction" description="Account changes automatically reverse the old balance effect and apply it to the new account." onClose={onClose}>
    <form className="grid gap-4" onSubmit={submit}>
      <div className="flex items-center justify-between rounded-2xl bg-brand/[.06] px-3 py-2 text-sm"><span className="font-semibold capitalize">{t(form.isLending ? 'Money lent' : form.kind.replaceAll('_', ' '))}</span><Badge>{form.currency}</Badge></div>
      {!markReceived && transaction.method==='standard' && ['income','refund'].includes(transaction.kind) && <>
        {transaction.refundMatchedToExpense
          ? <Button type="button" variant="secondary" loading={refund.isPending} onClick={()=>refund.mutate({expenseId:null},{onSuccess:onClose})}>{t('Remove refund link and treat as income')}</Button>
          : <Button type="button" variant="secondary" onClick={()=>setLinkRefund(true)}>{t('Link refund')}</Button>}
        <FormError error={refund.error}/>
      </>}
      {(transaction.recurringDueOn||transaction.transferGroupId) && <p className="text-sm text-muted">{t('Reverse the linked payment before changing its amount or type.')}</p>}
      {!transaction.recurringDueOn && !transaction.transferGroupId && !markReceived && transaction.bankSynced && transaction.method === 'standard' &&
        !transaction.isLending && !transaction.incomeMonths && ['income','expense'].includes(transaction.kind) &&
        <Button type="button" variant="secondary" disabled={update.isPending} onClick={() => setCorrectingDirection(true)}>
          {t('Change bank direction')}
        </Button>}
      {!transaction.recurringDueOn && ['income', 'reimbursement'].includes(transaction.kind) && <Field label="Money received as"><Select value={form.kind} disabled={update.isPending} onChange={event => setForm({ ...form, incomeMonths: null, kind: event.target.value as 'income' | 'reimbursement', originalTransactionId: null, reimbursementAllocations: [], categoryId: null, method: 'standard', recurringRuleId: null, amortizationStart: null, amortizationEnd: null })}><option value="income">{t('Income')}</option><option value="reimbursement">{t('Someone paid me back')}</option></Select></Field>}
      {form.kind === 'reimbursement' && <p className="rounded-2xl bg-teal-50 p-3 text-sm text-teal-950">{t('Choose which expenses this received payment covers. No new bank movement is created.')}</p>}
      {!transaction.transferGroupId && !transaction.recurringDueOn && transaction.kind === 'expense' && <Field label="Expense type"><Select value={form.isLending ? 'lending' : form.kind === 'transfer' ? 'transfer' : form.method} onChange={event => changeExpenseType(event.target.value)} disabled={update.isPending}>
        <option value="standard">{t("Expense")}</option><option value="lending">{t("Money lent")}</option><option value="amortized">{t("Spread cost")}</option><option value="recurring">{t("Regular payment")}</option><option value="transfer">{t("Transfer")}</option>
      </Select></Field>}
      {form.kind === 'transfer' && transaction.kind === 'expense' && <p className="text-sm text-muted">{t('Choose the account that received this money, including cash for a withdrawal. Transfers between accounts in the same currency are excluded from spending. If both sides were imported, use Pair your own transfers.')}</p>}
      {form.kind === 'income' && <SpreadIncome months={form.incomeMonths} onChange={incomeMonths => setForm({ ...form, incomeMonths })} />}
      {form.isLending && <LendingFields borrower={form.loanBorrower} dueOn={form.loanDueOn} onChange={(loanBorrower,loanDueOn)=>setForm({...form,loanBorrower,loanDueOn})}/>}
      <Field label="Amount"><Input readOnly={!!(transaction.bankSynced||transaction.transferGroupId||transaction.recurringDueOn)} inputMode="decimal" pattern="\d+([.,]\d{1,4})?" value={form.amount} onChange={(event) => setForm({ ...form, amount: event.target.value })} required /></Field>
      {hasSource && <Field label={form.kind === 'transfer' ? 'From account' : 'Paid from'}><Select disabled={!!transaction.bankSynced} value={form.sourceAccountId ?? ''} onChange={(event) => setForm({ ...form, sourceAccountId: event.target.value })} required><option value="">{t("Choose account")}</option>{accountOptions.map((item) => <option translate="no" key={item.id} value={item.id}>{item.name}{item.isArchived ? ` · ${t('archived')}` : ''}</option>)}</Select></Field>}
      {hasDestination && <Field label={form.kind === 'transfer' ? 'To account' : 'Received into'} error={invalidTransfer ? 'Choose two different accounts.' : undefined}><Select disabled={!!transaction.bankSynced && transaction.kind!=='expense'} value={form.destinationAccountId ?? ''} onChange={(event) => setForm({ ...form, destinationAccountId: event.target.value })} required><option value="">{t("Choose account")}</option>{accountOptions.filter(item => form.kind !== 'transfer' || item.id !== form.sourceAccountId).map((item) => <option translate="no" key={item.id} value={item.id}>{item.name}{item.isArchived ? ` · ${t('archived')}` : ''}</option>)}</Select></Field>}
      {form.kind === 'reimbursement' && <RepaymentDetails mixed={!!form.remainderIsIncome} setMixed={value=>setForm({...form,remainderIsIncome:value})} original={form.originalTransactionId} shares={form.reimbursementAllocations ?? []} amount={form.amount} currency={form.currency} previous={transaction} onValidityChange={setInvalidRepayment} onChange={(id, items, inherited) => setForm({ ...form, originalTransactionId: id, reimbursementAllocations: items, ...(inherited !== undefined ? {categoryId: inherited} : {}) })} />}
      {form.kind !== 'transfer' && form.kind !== 'reimbursement' && !form.isLending && <Field label="Category" hint="What kind of spending or income was this?"><Select value={form.categoryId ?? ''} onChange={(event) => setForm({ ...form, categoryId: event.target.value || null })}><option value="">{t("Uncategorized")}</option>{categoryOptions.map((item) => <option translate="no" key={item.id} value={item.id}>{categoryLabel(item,t)}{item.isArchived ? ` · ${t('archived')}` : ''}</option>)}</Select></Field>}
      <Field label={`${t('Date & time')} · ${timezone}`}><Input type="datetime-local" value={when} onChange={(event) => setWhen(event.target.value)} required /></Field>
      {form.method === 'amortized' && <div className="rounded-2xl bg-amber-50 p-4"><p className="mb-3 text-sm text-muted">{t('Your balance and spending include the full price today. The daily cost is also spread over the days you use it.')}</p><div className="grid grid-cols-2 gap-3"><Field label="Use starts"><Input type="date" value={form.amortizationStart ?? ''} onChange={(event) => setForm({ ...form, amortizationStart: event.target.value })} required /></Field><Field label="Use ends" error={invalidDates ? 'Use ends must be on or after use starts.' : undefined}><Input type="date" min={form.amortizationStart ?? undefined} value={form.amortizationEnd ?? ''} onChange={(event) => setForm({ ...form, amortizationEnd: event.target.value })} required /></Field></div></div>}
      {newRegularPayment && schedule && <div className="grid gap-3 rounded-2xl bg-brand/[.06] p-4">
        <p className="text-sm text-muted">{t('This payment is already recorded. Create a reminder for future payments without charging your account again.')}</p>
        <Field label="Payment name"><Input value={schedule.name} maxLength={120} onChange={event => setSchedule({ ...schedule, name: event.target.value })} required /></Field>
        <div className="grid grid-cols-2 gap-3"><Field label="Every"><Input type="number" min="1" max="10000" value={schedule.intervalCount} onChange={event => setSchedule({ ...schedule, intervalCount: Number(event.target.value) })} required /></Field><Field label="Unit"><Select value={schedule.intervalUnit} onChange={event => setSchedule({ ...schedule, intervalUnit: event.target.value as PaymentScheduleInput['intervalUnit'] })}>{['day', 'week', 'month', 'year'].map(unit => <option key={unit} value={unit}>{unit}</option>)}</Select></Field></div>
        <Field label="Next payment" error={invalidSchedule && schedule.nextDueOn <= when.slice(0, 10) ? 'The next payment must be after this payment.' : undefined}><Input type="date" min={when ? addCalendarDays(when.slice(0, 10), 1) : undefined} value={schedule.nextDueOn} onChange={event => setSchedule({ ...schedule, nextDueOn: event.target.value })} required /></Field>
      </div>}
      {form.method === 'recurring' && transaction.recurringRuleId && <p className="text-sm text-muted">{t('This transaction is linked to a regular payment. Manage its schedule in Regular payments.')}</p>}
      {form.method !== 'recurring' && transaction.recurringRuleId && <p className="text-sm text-muted">{t('This change unlinks this transaction. Its regular payment schedule stays active; pause it in Regular payments if needed.')}</p>}
      <Field label="Note" hint="Optional"><Input value={form.description ?? ''} maxLength={2000} onChange={(event) => setForm({ ...form, description: event.target.value || null })} /></Field>
      <FormError error={update.error} />
      <div className="modal-actions"><Button type="button" variant="secondary" className="flex-1" onClick={onClose} disabled={update.isPending}>{t("Cancel")}</Button><Button className="flex-1" loading={update.isPending} disabled={invalidTransfer || invalidDates || invalidSchedule || (form.kind === 'reimbursement' && invalidRepayment)}>{t("Save changes")}</Button></div>
    </form>
  </Modal>;
}
