import { useState, type FormEvent } from 'react';
import { transactionCategoryKind } from '../../shared/transactionAssignment';
import { useBulkAssignTransactions, useCategories, useEvents } from '../api/queries';
import type { Transaction } from '../api/types';
import { Button, ErrorState, Field, FormError, LoadingState, Modal, Select } from '../components/ui';
import { useLanguage } from '../i18n';
import { categoryLabel } from '../utils/categoryLabel';

export function BulkAssignmentDialog({ action, transactions, onClose, onSaved }: {
  action: 'event' | 'category';
  transactions: Transaction[];
  onClose: () => void;
  onSaved: (count: number) => void;
}) {
  const { t } = useLanguage();
  const assigningEvent = action === 'event';
  const events = useEvents(assigningEvent);
  const categories = useCategories();
  const query = assigningEvent ? events : categories;
  const [target, setTarget] = useState('');
  const assignment = useBulkAssignTransactions();
  const categoryKinds = new Set(transactions.map(item => transactionCategoryKind(item.kind, !!item.destinationAccountId)));
  const categoryOptions = categories.data?.filter(item =>
    !item.isArchived && (item.kind === 'both' || (categoryKinds.size === 1 && categoryKinds.has(item.kind)))) ?? [];
  const options = assigningEvent
    ? events.data ?? []
    : [{ id: 'uncategorized', name: t('Uncategorized') }, ...categoryOptions.map(item => ({ id: item.id, name: categoryLabel(item, t) }))];

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (assignment.isPending || !options.some(item => item.id === target)) return;
    const transactionIds = transactions.map(item => item.id);
    assignment.mutate(assigningEvent ? { action, transactionIds, eventId: target }
      : { action, transactionIds, categoryId: target === 'uncategorized' ? null : target }, {
      onSuccess: () => onSaved(transactionIds.length),
    });
  };

  return <Modal open title={assigningEvent ? 'Assign to event' : 'Set category'}
    description={t('{count} selected', { count: transactions.length })}
    closeDisabled={assignment.isPending} onClose={onClose}>
    {query.isPending ? <LoadingState /> : query.isError ? <ErrorState error={query.error} retry={query.refetch} /> :
      options.length === 0 ? <p className="text-sm text-muted">{t('Create an event before assigning transactions.')}</p> :
      <form className="grid gap-4" onSubmit={submit}>
        <Field label={assigningEvent ? 'Event' : 'Category'}>
          <Select required value={target} onChange={event => setTarget(event.target.value)} disabled={assignment.isPending}>
            <option value="">{t(assigningEvent ? 'Choose event' : 'Choose category')}</option>
            {options.map(item => <option key={item.id} value={item.id} translate="no">{item.name}</option>)}
          </Select>
        </Field>
        <FormError error={assignment.error} />
        <div className="modal-actions justify-end">
          <Button type="submit" disabled={!options.some(item => item.id === target)} loading={assignment.isPending}>Apply to selection</Button>
        </div>
      </form>}
  </Modal>;
}
