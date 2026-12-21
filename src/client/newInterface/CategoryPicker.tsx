import { Link } from 'react-router-dom';
import { transactionCategoryKind } from '../../shared/transactionAssignment';
import { useBulkAssignTransactions, useCategories } from '../api/queries';
import type { Transaction } from '../api/types';
import { ErrorState, FormError, LoadingState, Modal } from '../components/ui';
import { useLanguage } from '../i18n';
import { categoryLabel } from '../utils/categoryLabel';
import { formatMoney } from '../utils/money';

export function CategoryPicker({ item, close, saved }: { item: Transaction; close: () => void; saved: () => void }) {
  const { t } = useLanguage();
  const categories = useCategories();
  const assignment = useBulkAssignTransactions();
  const kind = transactionCategoryKind(item.kind, Boolean(item.destinationAccountId));
  const options = categories.data?.filter(category =>
    !category.isArchived && (category.kind === 'both' || category.kind === kind));
  return <Modal open onClose={close} title="Set category" closeDisabled={assignment.isPending}>
    <p className="mb-3 break-words text-sm">
      {item.description || item.merchant || t(item.kind.replaceAll('_', ' '))} · <strong>{formatMoney(item.amount, item.currency)}</strong>
    </p>
    <FormError error={assignment.error} />
    {categories.isPending ? <LoadingState/> :
      categories.isError ? <ErrorState error={categories.error} retry={() => categories.refetch()} /> :
      options?.length ? <div className="xp-category-options">
        {options.map(category => <button key={category.id} type="button" disabled={assignment.isPending}
          aria-busy={assignment.isPending && assignment.variables?.action === 'category' && assignment.variables.categoryId === category.id}
          onClick={() => assignment.mutate({action:'category', categoryId:category.id, transactionIds:[item.id]}, { onSuccess:saved })}>
          <span aria-hidden="true" style={{backgroundColor:category.color ?? '#315f61'}}/>
          <span translate="no">{categoryLabel(category,t)}</span>
        </button>)}
      </div> : <>
        <p>{t('No compatible categories')}</p>
        <Link className="xp-link" to="/app/categories">{t('Add category')} →</Link>
      </>}
  </Modal>;
}
