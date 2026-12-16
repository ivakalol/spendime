import { interfaceLocale } from '../i18n';
const DECIMAL = /^([+-]?)(\d+)(?:\.(\d+))?$/;

// Remove storage padding when loading a form, without rounding meaningful digits.
export function moneyInputValue(value: string): string {
  return value.replace(/(\.\d{2}\d*?)0+$/, '$1');
}

function parts(value: string, fractionDigits = 2) {
  const match = DECIMAL.exec(value.trim());
  if (!match) return { negative: false, whole: '0', fraction: ''.padEnd(fractionDigits, '0') };
  const negative = match[1] === '-';
  let whole = (match[2] ?? '0').replace(/^0+(?=\d)/, '');
  const source = match[3] ?? '';
  let fraction = source.slice(0, fractionDigits).padEnd(fractionDigits, '0');
  const roundDigit = source[fractionDigits] ?? '0';
  if (roundDigit >= '5') {
    const scaled = BigInt(whole + fraction) + 1n;
    const padded = scaled.toString().padStart(fractionDigits + 1, '0');
    whole = fractionDigits ? padded.slice(0, -fractionDigits) || '0' : padded;
    fraction = fractionDigits ? padded.slice(-fractionDigits) : '';
  }
  return { negative: negative && (whole !== '0' || /[1-9]/.test(fraction)), whole, fraction };
}

export function formatMoney(value: string | null | undefined, currency = 'EUR', locale?: string, preservePrecision = false): string {
  const safe = value ?? '0';
  const resolvedLocale = locale ?? interfaceLocale();
  const options = { style: 'currency', currency, currencyDisplay: 'symbol' } as const;
  const standardFormatter = new Intl.NumberFormat(resolvedLocale, options);
  const standardDigits = standardFormatter.resolvedOptions().maximumFractionDigits ?? 2;
  const significantDigits = preservePrecision ? (DECIMAL.exec(safe.trim())?.[3] ?? '').replace(/0+$/, '').length : 0;
  const digits = Math.max(standardDigits, significantDigits);
  const formatter = digits === standardDigits ? standardFormatter : new Intl.NumberFormat(resolvedLocale, {
    ...options, minimumFractionDigits: digits, maximumFractionDigits: digits,
  });
  const { negative, whole, fraction } = parts(safe, digits);
  // Intl handles locale grouping on a BigInt; the fraction remains exact decimal text.
  const formatted = formatter.formatToParts(BigInt(whole)).map(part => part.type === 'fraction' ? fraction : part.value).join('');
  return negative ? `−${formatted}` : formatted;
}

export function formatExactMoney(value: string, currency: string): string {
  return formatMoney(value, currency, undefined, true);
}

export function formatPercent(value: string | null | undefined): string {
  if (value == null) return '—';
  const { negative, whole, fraction } = parts(value, 2);
  const positive = !negative && !/^0(?:\.0+)?$/.test(value);
  return `${positive ? '+' : negative ? '−' : ''}${whole}${interfaceLocale() === 'bg-BG' ? ',' : '.'}${fraction}%`;
}

export function decimalSign(value: string | null | undefined): -1 | 0 | 1 {
  if (!value || /^[-+]?0*(?:\.0*)?$/.test(value)) return 0;
  return value.trim().startsWith('-') ? -1 : 1;
}
