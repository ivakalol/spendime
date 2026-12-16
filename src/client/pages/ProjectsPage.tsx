import { ArrowLeft, FolderOpen, Link2, Plus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useCreateProject, useMe, useProjectEntries, useProjects, useSetTransactionProject, useTransactions, useUpdateProject } from '../api/queries';
import type { Project } from '../api/types';
import { CurrencySelect } from '../components/CurrencySelect';
import { Badge, Button, Card, EmptyState, ErrorState, Field, FormError, Input, LoadingState, Modal, PageHeader, Select } from '../components/ui';
import { useLanguage } from '../i18n';
import { formatInTimezone } from '../utils/dateTime';
import { decimalSign, formatExactMoney, moneyInputValue } from '../utils/money';

const pageSize = 25;

export default function ProjectsPage() {
  const { t } = useLanguage();
  const projects = useProjects();
  const me = useMe();
  const [params, setParams] = useSearchParams();
  const projectId = params.get('project');
  const project = projects.data?.find(item => item.id === projectId);
  const [editor, setEditor] = useState<Project | 'new' | null>(null);

  return <>
    {project && <Link to="/app/projects" className="mb-3 inline-flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm font-semibold text-brand focus-visible:ring-2 focus-visible:ring-accent">
      <ArrowLeft className="size-4" />{t('All projects')}
    </Link>}
    <PageHeader title={project ? project.name : 'Projects'}
      translateTitle={!project}
      description={project ? undefined : 'Budget for a trip, purchase, or other project across your existing expenses.'}
      action={project ? <Button variant="secondary" onClick={() => setEditor(project)}>Edit budget</Button> :
        <Button onClick={() => setEditor('new')}><Plus className="size-4" />{t('New project')}</Button>}
    />
    {projects.isPending ? <LoadingState /> :
      projects.isError ? <ErrorState error={projects.error} retry={projects.refetch} /> :
      project ? <ProjectDetails key={project.id} project={project} timezone={me.data?.timezone ?? 'UTC'} /> :
      projectId ? <EmptyState icon={<FolderOpen />} title="Project unavailable" description="Choose a project from your list."
        action={<Button variant="secondary" onClick={() => setParams({})}>All projects</Button>} /> :
      projects.data.length === 0 ? <EmptyState icon={<FolderOpen />} title="No projects yet"
        description="Create a project budget, then link purchases you already recorded."
        action={<Button variant="secondary" onClick={() => setEditor('new')}>New project</Button>} /> :
      <div className="grid gap-3 md:grid-cols-2">
        {projects.data.map(item => <Card key={item.id}>
          <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
            <h2 className="min-w-0 break-words text-lg font-bold">
              <Link className="rounded-md text-brand underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-accent"
                to={`?project=${item.id}`} translate="no">{item.name}</Link>
            </h2>
            {item.isArchived && <Badge>Archived</Badge>}
          </div>
          <BudgetTotals project={item} />
        </Card>)}
      </div>}
    {editor && <ProjectEditor project={editor === 'new' ? null : editor} defaultCurrency={me.data?.baseCurrency ?? 'EUR'}
      onClose={() => setEditor(null)} onCreated={id => setParams({ project: id })} />}
  </>;
}

function BudgetTotals({ project }: { project: Project }) {
  const { t } = useLanguage();
  const overBudget = decimalSign(project.remaining) < 0;
  return <dl className="grid grid-cols-3 gap-3">
    <div className="min-w-0">
      <dt className="text-xs font-medium text-muted">{t('Budget')}</dt>
      <dd className="money-value mt-1 font-semibold">{formatExactMoney(project.budget, project.currency)}</dd>
    </div>
    <div className="min-w-0">
      <dt className="text-xs font-medium text-muted">{t('Net spent')}</dt>
      <dd className="money-value mt-1 font-semibold">{formatExactMoney(project.spent, project.currency)}</dd>
    </div>
    <div className="min-w-0">
      <dt className="text-xs font-medium text-muted">{t(overBudget ? 'Over budget' : 'Remaining')}</dt>
      <dd className={`money-value mt-1 font-semibold ${overBudget ? 'text-rose-700' : 'text-brand'}`}>
        {formatExactMoney(overBudget ? project.remaining.slice(1) : project.remaining, project.currency)}
      </dd>
    </div>
  </dl>;
}

function ProjectEditor({ project, defaultCurrency, onClose, onCreated }: {
  project: Project | null; defaultCurrency: string; onClose: () => void; onCreated: (id: string) => void;
}) {
  const [name, setName] = useState(project?.name ?? '');
  const [budget, setBudget] = useState(project ? moneyInputValue(project.budget) : '');
  const [currency, setCurrency] = useState(project?.currency ?? defaultCurrency);
  const create = useCreateProject();
  const update = useUpdateProject(project?.id ?? '');
  const mutation = project ? update : create;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (project) update.mutate({ name, budget }, { onSuccess: onClose });
    else create.mutate({ name, budget, currency }, {
      onSuccess: saved => { onClose(); onCreated(saved.id); },
    });
  };
  return <Modal open title={project ? 'Edit budget' : 'New project'} onClose={onClose} closeDisabled={mutation.isPending}>
    <form className="grid gap-4" onSubmit={submit}>
      <Field label="Project name"><Input required maxLength={100} value={name} onChange={event => setName(event.target.value)} /></Field>
      <Field label="Budget"><Input required inputMode="decimal" value={budget} onChange={event => setBudget(event.target.value)} /></Field>
      <Field label="Currency"><CurrencySelect disabled={!!project || mutation.isPending} value={currency} onChange={setCurrency} /></Field>
      <FormError error={mutation.error} />
      <div className="modal-actions justify-end"><Button loading={mutation.isPending}>{project ? 'Save budget' : 'Create project'}</Button></div>
    </form>
  </Modal>;
}

function ProjectDetails({ project, timezone }: { project: Project; timezone: string }) {
  const { t } = useLanguage();
  const [page, setPage] = useState(0);
  const [picking, setPicking] = useState(false);
  const lastPage = Math.max(0, Math.ceil(project.entryCount / pageSize) - 1);
  const visiblePage = Math.min(page, lastPage);
  const entries = useProjectEntries(project.id, pageSize, visiblePage * pageSize);
  const change = useSetTransactionProject();
  const update = useUpdateProject(project.id);

  return <div className="grid gap-4">
    <Card>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-semibold text-ink">{t('Project totals')}</span>
        {project.isArchived && <Badge>Archived</Badge>}
      </div>
      <BudgetTotals project={project} />
      <div className="mt-4 flex flex-wrap gap-x-6 gap-y-1 border-t border-brand/10 pt-3 text-sm text-muted">
        <span>{t('Refunds')} <strong className="money-value">{formatExactMoney(project.refundTotal, project.currency)}</strong></span>
        <span>{t('Reimbursements')} <strong className="money-value">{formatExactMoney(project.reimbursementTotal, project.currency)}</strong></span>
      </div>
    </Card>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-lg font-bold text-ink">{t('Linked transactions')}</h2>
      {!project.isArchived && <Button onClick={() => setPicking(true)}><Link2 className="size-4" />{t('Link existing transaction')}</Button>}
    </div>
    <FormError error={change.error} />
    {entries.isPending ? <LoadingState /> : entries.isError ? <ErrorState error={entries.error} retry={entries.refetch} /> :
      entries.data.length === 0 ? <EmptyState icon={<Link2 />} title="No linked transactions" description="Linked purchases and separately recorded refunds will appear here." /> :
      <Card><ul className="divide-y divide-brand/10">
        {entries.data.map(item => <li key={item.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2 py-3 first:pt-0 last:pb-0 sm:gap-x-5">
          <div className="min-w-0 break-words">
            <p className="font-semibold">{item.description || item.merchant || t(item.kind === 'refund' ? 'Refund' : 'Expense')}</p>
            <p className="mt-1 text-xs text-muted">{formatInTimezone(item.occurredAt, timezone)}</p>
            {item.kind === 'expense' && (decimalSign(item.refundAmount) > 0 || decimalSign(item.reimbursedAmount) > 0) &&
              <p className="mt-1 text-xs text-muted">{t('Paid {paid} · refunded {refund} · reimbursed {reimbursement}', {
                paid: formatExactMoney(item.amount, item.currency), refund: formatExactMoney(item.refundAmount, item.currency),
                reimbursement: formatExactMoney(item.reimbursedAmount, item.currency),
              })}</p>}
          </div>
          <div className="text-right">
            <p className="money-value font-semibold">{formatExactMoney(item.netAmount, item.currency)}</p>
            <Button variant="ghost" className="px-2" disabled={change.isPending}
              onClick={() => change.mutate({ transactionId: item.id, projectId: null })}>Unlink</Button>
          </div>
        </li>)}
      </ul></Card>}
    {lastPage > 0 && <div className="flex justify-between gap-2">
      <Button variant="secondary" disabled={visiblePage === 0} onClick={() => setPage(visiblePage - 1)}>Previous</Button>
      <Button variant="secondary" disabled={visiblePage === lastPage} onClick={() => setPage(visiblePage + 1)}>Next</Button>
    </div>}
    <FormError error={update.error} />
    <div><Button variant="secondary" loading={update.isPending} onClick={() => update.mutate({ isArchived: !project.isArchived })}>
      {project.isArchived ? 'Restore project' : 'Archive project'}
    </Button></div>
    {picking && <ProjectTransactionPicker project={project} timezone={timezone} onClose={() => setPicking(false)} />}
  </div>;
}

function ProjectTransactionPicker({ project, timezone, onClose }: { project: Project; timezone: string; onClose: () => void }) {
  const { t } = useLanguage();
  const [kind, setKind] = useState('expense');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const query = useTransactions(new URLSearchParams({
    kind, currency: project.currency, projectLinkable: 'true', search, limit: String(pageSize), offset: String(page * pageSize),
  }));
  const change = useSetTransactionProject();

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
        query.data.data.length === 0 ? <p className="py-4 text-sm text-muted">{t('No matching transactions in {currency}.', { currency: project.currency })}</p> :
        <ul className="divide-y divide-brand/10">
          {query.data.data.map(item => {
            const alreadyLinked = item.projectId === project.id;
            return <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <div className="min-w-0 flex-1 basis-40 break-words">
                <p className="text-sm font-semibold">{item.description || item.merchant || t(kind === 'refund' ? 'Refund' : 'Expense')}</p>
                <p className="mt-1 text-xs text-muted">{item.bankOccurredOn ?? formatInTimezone(item.occurredAt, timezone)} · {formatExactMoney(item.amount, item.currency)}</p>
                {item.projectName && <span className="text-xs text-muted" translate="no">{item.projectName}</span>}
              </div>
              <Button variant="secondary" disabled={alreadyLinked || change.isPending || query.isPlaceholderData}
                loading={change.isPending && change.variables?.transactionId === item.id}
                onClick={() => change.mutate({ transactionId: item.id, projectId: project.id }, { onSuccess: onClose })}>
                {t(alreadyLinked ? 'Linked' : item.projectId ? 'Move here' : 'Link')}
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
