import { useCorrectBankDirection } from '../api/queries';
import type { Transaction } from '../api/types';
import { Button, FormError, Modal } from '../components/ui';
import { useLanguage } from '../i18n';
import { formatMoney } from '../utils/money';

export function BankDirectionDialog({ transaction, onBack, onClose }: {
  transaction: Transaction;
  onBack: () => void;
  onClose: () => void;
}) {
  const { t } = useLanguage();
  const payment = useCorrectBankDirection(transaction.id);
  const debit = transaction.kind === 'income';
  const amount = formatMoney(transaction.amount, transaction.currency);
  return <Modal open onClose={onBack} closeDisabled={payment.isPending} title="Change bank direction">
    <p className="text-sm text-muted">{t('This changes the recorded balance for this bank movement.')}</p>
    <p className="my-4 font-semibold">
      {debit ? `+${amount} → −${amount}` : `−${amount} → +${amount}`}
    </p>
    <FormError error={payment.error} />
    <div className="modal-actions">
      <Button type="button" variant="secondary" onClick={onBack} disabled={payment.isPending}>{t('Back to edit')}</Button>
      <Button type="button" loading={payment.isPending}
        onClick={() => payment.mutate({ direction: debit ? 'debit' : 'credit' }, { onSuccess: onClose })}>
        {t(debit ? 'Change to debit (expense)' : 'Change to credit (income)')}
      </Button>
    </div>
  </Modal>;
}
