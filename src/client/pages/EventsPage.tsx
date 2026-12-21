import { useInterface } from '../experimental/Interface';
import { ArrowLeft, CalendarDays, ChevronRight, Link2, Plus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useCreateEvent, useEventEntries, useEvents, useEventSpending, useMe, useRenameEvent, useSetTransactionGroup } from '../api/queries';
import type { EventCategory, EventEntry, EventRecord, EventSpending } from '../api/types';
import { Button, Card, EmptyState, ErrorState, Field, FormError, Input, LoadingState, Modal, PageHeader } from '../components/ui';
import { SpendingGroupPicker } from '../features/SpendingGroupPicker';
import { useLanguage } from '../i18n';
import { categoryLabel } from '../utils/categoryLabel';
import { formatInTimezone } from '../utils/dateTime';
import { formatExactMoney } from '../utils/money';

const pageSize = 25;

function spendingCategory({ categoryName, isSystem }: EventCategory | EventEntry, t: (key: string) => string) {
  return categoryName ? categoryLabel({ name: categoryName, isSystem }, t) : t('Uncategorized');
}

export default function EventsPage() {
  const { experimental } = useInterface();
  const { t } = useLanguage();
  const events = useEvents();
  const me = useMe();
  const [params, setParams] = useSearchParams();
  const eventId = params.get('event');
  const event = events.data?.find(item => item.id === eventId);
  const [editing, setEditing] = useState(false);

  return <>
    {event && <Link to="/app/events" className="mb-3 inline-flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm font-semibold text-brand focus-visible:ring-2 focus-visible:ring-accent">
      <ArrowLeft className="size-4" aria-hidden="true" />{t('All events')}
    </Link>}
    <PageHeader title={event?.name ?? 'Events'} translateTitle={!event}
      description={event ? undefined : 'See what you spent on a trip, celebration, or other activity.'}
      action={event ? <Button variant="secondary" onClick={() => setEditing(true)}>Rename event</Button> :
        <Button onClick={() => setEditing(true)}><Plus className="size-4" />{t('New event')}</Button>}
    />
    {experimental && !event && <div className="xp-related"><Link to="/app/projects">{t('Plan a budget in Projects')} →</Link></div>}
    {events.isPending ? <LoadingState /> : events.isError ? <ErrorState error={events.error} retry={events.refetch} /> :
      event ? <EventDetails key={event.id} id={event.id} timezone={me.data?.timezone ?? 'UTC'} /> :
      eventId ? <EmptyState icon={<CalendarDays />} title="Event unavailable" description="Choose an event from your list."
        action={<Button variant="secondary" onClick={() => setParams({})}>All events</Button>} /> :
      events.data.length === 0 ? <EmptyState icon={<CalendarDays />} title="No events yet"
        description="Create an event, then link the expenses you want to see together." /> :
      <ul className={experimental ? 'xp-events' : 'grid gap-3 md:grid-cols-2'}>
        {events.data.map(item => <li key={item.id}>
          <Link to={`?event=${item.id}`} className="flex min-h-16 items-center gap-3 rounded-[1.4rem] border border-brand/10 bg-surface px-4 py-3 text-brand shadow-soft hover:bg-brand/[.04] focus-visible:ring-2 focus-visible:ring-accent">
            <CalendarDays className="size-5 shrink-0" aria-hidden="true" />
            <span className="min-w-0 flex-1 break-words font-semibold" translate="no">{item.name}</span>
            <ChevronRight className="size-4 shrink-0" aria-hidden="true" />
          </Link>
        </li>)}
      </ul>}
    {editing && <EventEditor event={event} onClose={() => setEditing(false)} onCreated={id => setParams({ event: id })} />}
  </>;
}

function EventEditor({ event, onClose, onCreated }: {
  event: EventRecord | undefined; onClose: () => void; onCreated: (id: string) => void;
}) {
  const [name, setName] = useState(event?.name ?? '');
  const create = useCreateEvent();
  const rename = useRenameEvent(event?.id ?? '');
  const mutation = event ? rename : create;
  const submit = (submission: FormEvent) => {
    submission.preventDefault();
    if (mutation.isPending || !name.trim()) return;
    if (event) rename.mutate({ name }, { onSuccess: onClose });
    else create.mutate({ name }, { onSuccess: saved => { onClose(); onCreated(saved.id); } });
  };
  return <Modal open title={event ? 'Rename event' : 'New event'} onClose={onClose} closeDisabled={mutation.isPending}>
    <form className="grid gap-4" onSubmit={submit}>
      <Field label="Event name"><Input value={name} onChange={event => setName(event.target.value)} required maxLength={100} /></Field>
      <FormError error={mutation.error} />
      <div className="modal-actions justify-end">
        <Button loading={mutation.isPending} disabled={!name.trim()}>{event ? 'Save name' : 'Create event'}</Button>
      </div>
    </form>
  </Modal>;
}

function EventDetails({ id, timezone }: { id: string; timezone: string }) {
  const { t } = useLanguage();
  const [page, setPage] = useState(0);
  const [picking, setPicking] = useState(false);
  const spending = useEventSpending(id);
  const count = spending.data?.totals.reduce((sum, total) => sum + total.entryCount, 0) ?? 0;
  const lastPage = Math.max(0, Math.ceil(count / pageSize) - 1);
  const visiblePage = Math.min(page, lastPage);
  const entries = useEventEntries(id, pageSize, visiblePage * pageSize);
  const change = useSetTransactionGroup('event');

  return <div className="grid gap-4">
    {spending.isPending ? <LoadingState /> : spending.isError ? <ErrorState error={spending.error} retry={spending.refetch} /> :
      <EventBreakdown spending={spending.data} />}
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-lg font-bold text-ink">{t('Linked transactions')}</h2>
      <Button onClick={() => setPicking(true)}><Link2 className="size-4" />{t('Link existing transaction')}</Button>
    </div>
    <FormError error={change.error} />
    {entries.isPending ? <LoadingState /> : entries.isError ? <ErrorState error={entries.error} retry={entries.refetch} /> :
      entries.data.length === 0 ? <EmptyState icon={<Link2 />} title="No linked transactions"
        description="Linked purchases and separately recorded refunds will appear here." /> :
      <Card><ul className="divide-y divide-brand/10">
        {entries.data.map(item => <li key={item.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3 py-3 first:pt-0 last:pb-0">
          <div className="min-w-0 break-words">
            <p className="font-semibold">{item.description || item.merchant || t(item.kind === 'refund' ? 'Refund' : 'Expense')}</p>
            <p className="mt-1 text-xs text-muted">{spendingCategory(item, t)} · {formatInTimezone(item.occurredAt, timezone)}</p>
          </div>
          <div className="text-right">
            <p className="money-value font-semibold">{formatExactMoney(item.netAmount, item.currency)}</p>
            <Button variant="ghost" className="px-2" disabled={change.isPending}
              onClick={() => change.mutate({ transactionId: item.id, groupId: null })}>Unlink</Button>
          </div>
        </li>)}
      </ul></Card>}
    {lastPage > 0 && <div className="flex justify-between gap-2">
      <Button variant="secondary" disabled={visiblePage === 0} onClick={() => setPage(visiblePage - 1)}>Previous</Button>
      <Button variant="secondary" disabled={visiblePage === lastPage} onClick={() => setPage(visiblePage + 1)}>Next</Button>
    </div>}
    {picking && <SpendingGroupPicker group="event" id={id} timezone={timezone} onClose={() => setPicking(false)} />}
  </div>;
}

function EventBreakdown({ spending }: { spending: EventSpending }) {
  const { t } = useLanguage();
  if (spending.totals.length === 0) return null;

  return <div className="grid gap-3 lg:grid-cols-[repeat(auto-fit,minmax(min(100%,18rem),1fr))]">
    {spending.totals.map(total => <Card key={total.currency}>
      <h2 className="text-sm font-semibold text-muted">{t('Net spent')} · {total.currency}</h2>
      <p className="money-value mt-1 text-2xl font-bold text-ink">{formatExactMoney(total.spent, total.currency)}</p>
      <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted">
        <span>{t('Refunds')} <strong className="money-value">{formatExactMoney(total.refundTotal, total.currency)}</strong></span>
        <span>{t('Reimbursements')} <strong className="money-value">{formatExactMoney(total.reimbursementTotal, total.currency)}</strong></span>
      </div>
      <h3 className="mt-4 border-t border-brand/10 pt-3 text-sm font-semibold text-ink">{t('Spending by category')}</h3>
      <dl className="mt-2 grid gap-2 text-sm">
        {spending.categories.filter(category => category.currency === total.currency).map(category =>
          <div key={category.categoryId ?? 'uncategorized'} className="flex flex-wrap justify-between gap-x-3 gap-y-1">
            <dt className="min-w-0 break-words text-muted">{spendingCategory(category, t)}</dt>
            <dd className="money-value font-semibold">{formatExactMoney(category.spent, total.currency)}</dd>
          </div>)}
      </dl>
    </Card>)}
  </div>;
}
