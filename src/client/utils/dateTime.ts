import { DEFAULT_TIMEZONE } from '../../shared/timezone';
import { interfaceLocale } from '../i18n';
export function formatInTimezone(value: string, timezone: string, options: Intl.DateTimeFormatOptions = {}): string {
  return new Intl.DateTimeFormat(interfaceLocale(), { timeZone: timezone, dateStyle: 'medium', timeStyle: 'short', ...options }).format(new Date(value));
}
// Calendar dates have no timezone offset; format them without moving their day.
export function formatCalendarDate(value: string): string {
  return new Intl.DateTimeFormat(interfaceLocale(), { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${value}T12:00:00Z`));
}
export function todayInTimezone(timezone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}
export function toZonedLocalInput(value: string, timezone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(value));
  const get = (kind: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === kind)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}`;
}
export function localInputNow(timezone = browserTimezone() ?? DEFAULT_TIMEZONE): string {
  return toZonedLocalInput(new Date().toISOString(), timezone);
}
export function browserTimezone(): string | undefined {
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (!timezone) return undefined;
  try {
    new Intl.DateTimeFormat('en', { timeZone: timezone });
    return timezone;
  } catch (error) {
    if (error instanceof RangeError) return undefined;
    throw error;
  }
}
export function addCalendarDays(date: string, days: number): string {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}
export function addCalendarMonths(date: string, months: number): string {
  const value = new Date(`${date}T12:00:00Z`);
  const day = value.getUTCDate();
  value.setUTCDate(1);
  value.setUTCMonth(value.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth() + 1, 0)).getUTCDate();
  value.setUTCDate(Math.min(day, lastDay));
  return value.toISOString().slice(0, 10);
}

// Converts wall-clock form input in an IANA zone to an instant. This is presentation/input
// plumbing only; authoritative reporting boundaries remain a backend responsibility.
export function zonedInputToIso(value: string, timezone: string): string {
  const [date = '', time = '00:00'] = value.split('T');
  const [year = 0, month = 1, day = 1] = date.split('-').map((part) => parseInt(part, 10));
  const [hour = 0, minute = 0] = time.split(':').map((part) => parseInt(part, 10));
  const desired = Date.UTC(year, month - 1, day, hour, minute);
  let guess = desired;
  for (let index = 0; index < 3; index += 1) {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(guess));
    const get = (kind: Intl.DateTimeFormatPartTypes) => parseInt(parts.find((part) => part.type === kind)?.value ?? '0', 10);
    const shown = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'));
    guess += desired - shown;
  }
  return new Date(guess).toISOString();
}
