import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useEvents, useProjects, useSetTransactionGroup } from '../api/queries';
import type { Transaction } from '../api/types';
import { Button, ErrorState, Field, FormError, LoadingState, Modal, Select } from '../components/ui';
import { useLanguage } from '../i18n';

export function TransactionGroupDialog({ group, transaction, onClose }: {
  group: 'project' | 'event'; transaction: Transaction; onClose: () => void;
}) {
  const { t } = useLanguage();
  const isProject = group === 'project';
  const projects = useProjects(isProject);
  const events = useEvents(!isProject);
  const query = isProject ? projects : events;
  const change = useSetTransactionGroup(group);
  const initialId = (isProject ? transaction.projectId : transaction.eventId) ?? '';
  const [selected, setSelected] = useState(initialId);
  const available = (isProject ? projects.data?.filter(project =>
    project.currency === transaction.currency && (!project.isArchived || project.id === initialId)) : events.data) ?? [];

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (selected !== initialId) {
      change.mutate({ transactionId: transaction.id, groupId: selected || null }, { onSuccess: onClose });
    }
  };
  return <Modal open title={isProject ? 'Assign to project' : 'Assign to event'} onClose={onClose} closeDisabled={change.isPending}>
    {query.isPending ? <LoadingState /> : query.isError ? <ErrorState error={query.error} retry={query.refetch} /> :
      <form className="grid gap-4" onSubmit={submit}>
        {available.length > 0 ? <Field label={isProject ? 'Project' : 'Event'}>
          <Select value={selected} onChange={event => setSelected(event.target.value)} disabled={change.isPending}>
            <option value="">{t(isProject ? 'No project' : 'No event')}</option>
            {available.map(item => <option key={item.id} value={item.id} translate="no">{item.name}</option>)}
          </Select>
        </Field> : <p className="text-sm text-muted">{isProject
          ? t('Create an active project in {currency} to link this transaction.', { currency: transaction.currency })
          : t('Create an event to link this transaction.')}</p>}
        <FormError error={change.error} />
        <div className="modal-actions justify-end">
          {available.length > 0 ?
            <Button type="submit" disabled={selected === initialId} loading={change.isPending}>{isProject ? 'Save project link' : 'Save event link'}</Button> :
            <Link to={isProject ? '/app/projects' : '/app/events'} onClick={onClose} className="rounded-2xl bg-brand px-4 py-3 text-sm font-semibold text-white focus-visible:ring-2 focus-visible:ring-accent">{t(isProject ? 'Open projects' : 'Open events')}</Link>}
        </div>
      </form>}
  </Modal>;
}
