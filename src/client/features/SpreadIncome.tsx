import { Field, Input } from '../components/ui';
import { useLanguage } from '../i18n';

export function SpreadIncome({ months, onChange }: {
  months?: number | null;
  onChange: (months: number | null) => void;
}) {
  const { t } = useLanguage();
  return <div className="space-y-2 rounded-xl border p-3">
    <label className="flex items-center gap-2 text-sm font-medium">
      <input type="checkbox" checked={months != null}
        onChange={event => onChange(event.target.checked ? 4 : null)} />
      {t('Spread income')}
    </label>
    {months != null && <Field label="Months" hint="Starts on the receipt date. Your balance and cash flow include the full amount immediately.">
      <Input type="number" min={2} max={120} step={1} required value={months || ''}
        onChange={event => onChange(Number(event.target.value))} />
    </Field>}
  </div>;
}
