import { useState } from 'react';
import { useApplyRepayment, useTransactions } from '../api/queries';
import type { Transaction } from '../api/types';
import { Button, ErrorState, Field, FormError, Input, Modal } from '../components/ui';
import { useLanguage } from '../i18n';
import { formatExactMoney, formatMoney, moneyInputValue } from '../utils/money';
import { decimal, units } from '../utils/analytics';

export function ReceivedPaymentPicker({ expense, onSelect, onClose, onNew }: { onNew:()=>void; expense: Transaction; onSelect: (item: Transaction) => void; onClose: () => void }) {
  const { t } = useLanguage();
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const query = useTransactions(new URLSearchParams({repaymentFor:expense.id,currency:expense.currency,search,limit:'25',offset:String(page*25),sort:'occurredAt',direction:'desc'}));
  return <Modal open title="Choose received payment" description="Select the bank transfer you already received. It will be linked to the expense without adding money twice." onClose={onClose}>
    <Button className="mb-3 w-full" onClick={onNew}>{t("Record new")}</Button><h3 className="font-bold">{t("Use existing")}</h3>
    <p className="mb-3 font-semibold" translate="no">{expense.isLending ? t('Money lent to {name}',{name:expense.loanBorrower ?? ''}) : expense.description || expense.merchant || t('Expense')} · {formatMoney(expense.amount,expense.currency)}</p>
    <Field label="Search received payments"><Input type="search" value={search} onChange={event=>{setSearch(event.target.value);setPage(0);}} maxLength={120}/></Field>
    {query.isPending && <p role="status">{t('Loading accounts…')}</p>}
    {query.isError && <ErrorState error={query.error} retry={()=>query.refetch()}/>}
    <div className="mt-3 grid gap-2">{query.data?.data.map(item=><Button key={item.id} variant="secondary" disabled={query.isPlaceholderData} onClick={()=>onSelect(item)}>
      <span translate="no">{item.description || item.merchant} · {item.bankOccurredOn ?? item.occurredAt.slice(0,10)} · {formatMoney(item.amount,item.currency)}
        {item.kind === 'reimbursement' && item.availableRepayment && <strong className="block">{t('Left to allocate: {amount}', {amount:formatExactMoney(item.availableRepayment,item.currency)})}</strong>}
      </span>
    </Button>)}</div>
    {query.isSuccess && !query.data.data.some(item=>item.currency===expense.currency) && <p className="mt-3 text-sm text-muted">{t('No received payments found. Try another search or page.')}</p>}
    <div className="mt-3 flex justify-between"><Button variant="ghost" disabled={!page} onClick={()=>setPage(page-1)}>{t('Previous')}</Button><Button variant="ghost" disabled={!query.data || (page+1)*25>=query.data.meta.total} onClick={()=>setPage(page+1)}>{t('Next')}</Button></div>
  </Modal>;
}

export function ApplyRepayment({ expense, receipt, onClose }: {
  expense: Transaction; receipt: Transaction; onClose: () => void;
}) {
  const { t } = useLanguage();
  const update = useApplyRepayment(receipt.id);
  const [mixed,setMixed]=useState(false);
  const available = units(receipt.availableRepayment ?? receipt.amount);
  const outstanding = units(expense.repaymentCapacity ?? expense.netExpenseAmount ?? expense.amount);
  const limit = available < outstanding ? available : outstanding;
  const [amount, setAmount] = useState(moneyInputValue(decimal(limit)));
  const entered = /^\d{1,15}(?:[.,]\d{1,4})?$/.test(amount) ? units(amount.replace(',', '.')) : 0n;
  const valid = entered > 0n && entered <= limit;
  const money = (value: bigint) => formatExactMoney(decimal(value), receipt.currency);
  return <Modal open closeDisabled={update.isPending} title="Someone paid me back" onClose={onClose}>
    <form className="grid gap-4" onSubmit={event => {
      event.preventDefault();
      if (valid && !update.isPending) update.mutate({expenseId:expense.id, amount,...(mixed && entered<available?{remainderIsIncome:true}:{})}, {onSuccess:onClose});
    }}>
      <p className="text-sm">{receipt.description || receipt.merchant || t('Money paid back')} · {formatExactMoney(receipt.amount, receipt.currency)}</p>
      <p className="font-semibold">{expense.loanBorrower || expense.description || expense.merchant || t('Expense')} · {money(outstanding)}</p>
      <p>{t("Available to allocate")} · {money(available)}</p>
      <p>{t("Already allocated")} · {money(units(receipt.amount)-available)}</p>
      <Field label="Returned for this expense" error={entered > limit ? t('Maximum: {amount}', {amount:money(limit)}) : undefined}>
        <Input inputMode="decimal" value={amount} onChange={event => setAmount(event.target.value)} required />
      </Field>
      {valid && <div aria-live="polite" className="grid gap-1 text-sm">
        <p>{expense.isLending ? `${t('Still owed to you')} · ${money(outstanding-entered)}` : t('Your share after this repayment: {amount}', {amount:money(outstanding-entered)})}</p>
        <p className="font-semibold text-brand">{t('Left to allocate: {amount}', {amount:money(available-entered)})}</p>
        {entered < available && <label><input type="checkbox" checked={mixed} onChange={event=>setMixed(event.target.checked)}/> {t('Count the remaining amount as income')}</label>}
        {!mixed && entered < available && <p>{t('Select this payment again from another expense to use the rest.')}</p>}
      </div>}
      <FormError error={update.error} />
      <div className="modal-actions">
        <Button type="button" variant="secondary" disabled={update.isPending} onClick={onClose}>{t('Cancel')}</Button>
        <Button loading={update.isPending} disabled={!valid}>{t('Save changes')}</Button>
      </div>
    </form>
  </Modal>;
}
