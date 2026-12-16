import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useProjects, useSetTransactionProject } from '../api/queries';
import type { Transaction } from '../api/types';
import { Button, ErrorState, Field, FormError, LoadingState, Modal, Select } from '../components/ui';
import { useLanguage } from '../i18n';

export function TransactionProjectDialog({ transaction, onClose }: { transaction: Transaction; onClose: () => void }) {
  const { t } = useLanguage();
  const projects = useProjects();
  const change = useSetTransactionProject();
  const initialId = transaction.projectId ?? '';
  const [selected, setSelected] = useState(initialId);
  const available = projects.data?.filter(project =>
    project.currency === transaction.currency && (!project.isArchived || project.id === initialId)) ?? [];

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (selected !== initialId) {
      change.mutate({ transactionId: transaction.id, projectId: selected || null }, { onSuccess: onClose });
    }
  };
  return <Modal open title="Assign to project" onClose={onClose} closeDisabled={change.isPending}>
    {projects.isPending ? <LoadingState /> : projects.isError ? <ErrorState error={projects.error} retry={projects.refetch} /> :
      <form className="grid gap-4" onSubmit={submit}>
        {available.length > 0 ? <Field label="Project">
          <Select value={selected} onChange={event => setSelected(event.target.value)} disabled={change.isPending}>
            <option value="">{t('No project')}</option>
            {available.map(project => <option key={project.id} value={project.id} translate="no">{project.name}</option>)}
          </Select>
        </Field> : <p className="text-sm text-muted">{t('Create an active project in {currency} to link this transaction.', { currency: transaction.currency })}</p>}
        <FormError error={change.error} />
        <div className="modal-actions justify-end">
          {available.length > 0 ?
            <Button type="submit" disabled={selected === initialId} loading={change.isPending}>Save project link</Button> :
            <Link to="/app/projects" onClick={onClose} className="rounded-2xl bg-brand px-4 py-3 text-sm font-semibold text-white focus-visible:ring-2 focus-visible:ring-accent">{t('Open projects')}</Link>}
        </div>
      </form>}
  </Modal>;
}
