import { useState } from 'react';
import { useSetTransactionGroup, useTransactions } from '../api/queries';
import { Button, ErrorState, Field, FormError, Input, LoadingState, Modal, Select } from '../components/ui';
import { useLanguage } from '../i18n';
import { formatInTimezone } from '../utils/dateTime';
import { formatExactMoney } from '../utils/money';

const pageSize = 25;

export function SpendingGroupPicker({ group, id, currency, timezone, onClose }: {
  group: 'project' | 'event'; id: string; currency?: string; timezone: string; onClose: () => void;
}) {
  const { t } = useLanguage();
  const [kind, setKind] = useState('expense');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const query = useTransactions(new URLSearchParams({
    kind, ...(currency ? { currency } : {}),
    [group === 'project' ? 'projectLinkable' : 'spendingLinkable']: 'true',
    search, limit: String(pageSize), offset: String(page * pageSize),
  }));
  const change = useSetTransactionGroup(group);

  return <Modal open title="Link existing transaction" onClose={onClose} closeDisabled={change.isPending}
    description="Bank-matched refunds and reimbursements follow their purchases. You can also link a separately recorded refund.">
    <div className="grid gap-3">
      <Field label="Type"><Select value={kind} onChange={event => { setKind(event.target.value); setPage(0); }}>
        <option value="expense">{t('Expenses')}</option><option value="refund">{t('Refunds')}</option>
      </Select></Field>
      <Field label="Search transactions"><Input type="search" maxLength={120} value={search}
        onChange={event => { setSearch(event.target.value); setPage(0); }} /></Field>
      <FormError error={change.error} />
      {query.isPending ? <LoadingState /> : query.isError ? <ErrorState error={query.error} retry={query.refetch} /> :
        query.data.data.length === 0 ? <p className="py-4 text-sm text-muted">{currency
          ? t('No matching transactions in {currency}.', { currency }) : t('No matching transactions.')}</p> :
        <ul className="divide-y divide-brand/10">
          {query.data.data.map(item => {
            const currentId = group === 'project' ? item.projectId : item.eventId;
            const currentName = group === 'project' ? item.projectName : item.eventName;
            const alreadyLinked = currentId === id;
            return <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <div className="min-w-0 flex-1 basis-40 break-words">
                <p className="text-sm font-semibold">{item.description || item.merchant || t(kind === 'refund' ? 'Refund' : 'Expense')}</p>
                <p className="mt-1 text-xs text-muted">{item.bankOccurredOn ?? formatInTimezone(item.occurredAt, timezone)} · {formatExactMoney(item.amount, item.currency)}</p>
                {currentName && <span className="text-xs text-muted" translate="no">{currentName}</span>}
              </div>
              <Button variant="secondary" disabled={alreadyLinked || change.isPending || query.isPlaceholderData}
                loading={change.isPending && change.variables?.transactionId === item.id}
                onClick={() => change.mutate({ transactionId: item.id, groupId: id }, { onSuccess: onClose })}>
                {t(alreadyLinked ? 'Linked' : currentId ? 'Move here' : 'Link')}
              </Button>
            </li>;
          })}
        </ul>}
      {(page > 0 || (query.data?.meta.total ?? 0) > pageSize) && <div className="flex justify-between">
        <Button variant="secondary" disabled={!page || query.isPlaceholderData || change.isPending} onClick={() => setPage(page - 1)}>Previous</Button>
        <Button variant="secondary" disabled={(page + 1) * pageSize >= (query.data?.meta.total ?? 0) || query.isPlaceholderData || change.isPending}
          onClick={() => setPage(page + 1)}>Next</Button>
      </div>}
    </div>
  </Modal>;
}
