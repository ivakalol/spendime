import { useState } from 'react';
import { useAccounts, usePayOccurrence, usePaymentCandidates } from '../api/queries';
import type { PlannedExpense } from '../api/types';
import { Button, Field, FormError, Input, Modal, Select } from '../components/ui';
import { useLanguage } from '../i18n';
import { formatCalendarDate, formatInTimezone, localInputNow, zonedInputToIso } from '../utils/dateTime';
import { formatMoney } from '../utils/money';

export function PlannedPayment({ expense, timezone, onClose }: {
  expense: PlannedExpense;
  timezone: string;
  onClose: () => void;
}) {
  const { t } = useLanguage();
  const [mode, setMode] = useState('existing');
  const [search, setSearch] = useState('');
  const [transactionId, setTransactionId] = useState('');
  const [accountId, setAccountId] = useState(expense.sourceAccountId);
  const [when, setWhen] = useState(() => localInputNow(timezone));
  const accounts = useAccounts(false);
  const candidates = usePaymentCandidates(expense.id, search, mode === 'existing');
  const payment = usePayOccurrence(expense.id, expense.dueOn);
  const availableAccounts = accounts.data?.filter(account => account.currency === expense.currency) ?? [];
  const canSubmit = mode === 'existing'
    ? candidates.data?.some(candidate => candidate.id === transactionId)
    : when && availableAccounts.some(account => account.id === accountId);

  return <Modal open onClose={onClose} closeDisabled={payment.isPending} title="Mark as paid">
    <form className="grid gap-4" onSubmit={event => {
      event.preventDefault();
      if (!canSubmit || payment.isPending) return;
      payment.mutate(mode === 'existing' ? { transactionId } : {
        sourceAccountId: accountId, occurredAt: zonedInputToIso(when, timezone),
      }, { onSuccess: onClose });
    }}>
      <p>{expense.name} · {formatCalendarDate(expense.dueOn)} · {formatMoney(expense.amount, expense.currency)}</p>
      <Field label="Payment">
        <Select value={mode} onChange={event => { setMode(event.target.value); payment.reset(); }}>
          <option value="existing">{t('Link existing expense')}</option>
          <option value="new">{t('Record new expense')}</option>
        </Select>
      </Field>
      {mode === 'existing' ? <>
        <Field label="Search expenses">
          <Input type="search" maxLength={120} value={search} onChange={event => {
            setSearch(event.target.value);
            setTransactionId('');
          }} />
        </Field>
        <Field label="Expense" hint="Choose an expense with the same amount and currency.">
          <Select required value={transactionId} onChange={event => setTransactionId(event.target.value)}>
            <option value="">{t('Choose an expense')}</option>
            {candidates.data?.map(item => <option key={item.id} value={item.id}>
              {item.name} · {item.accountName} · {formatInTimezone(item.occurredAt, timezone)}
            </option>)}
          </Select>
        </Field>
        {candidates.data?.length === 0 && <p className="text-sm text-muted">{t('No matching expenses found.')}</p>}
        <FormError error={candidates.error} />
      </> : <>
        <Field label="From account">
          <Select required value={accountId} onChange={event => setAccountId(event.target.value)}>
            <option value="">{t('Choose')}</option>
            {availableAccounts.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}
          </Select>
        </Field>
        <Field label="Actual payment date & time">
          <Input required type="datetime-local" value={when} onChange={event => setWhen(event.target.value)} />
        </Field>
        <FormError error={accounts.error} />
      </>}
      <FormError error={payment.error} />
      <div className="modal-actions">
        <Button type="button" variant="ghost" disabled={payment.isPending} onClick={onClose}>{t('Cancel')}</Button>
        <Button disabled={!canSubmit} loading={payment.isPending}>{t('Mark as paid')}</Button>
      </div>
    </form>
  </Modal>;
}
