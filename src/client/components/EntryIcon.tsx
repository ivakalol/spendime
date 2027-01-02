import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, Car, GraduationCap, HandCoins, HeartPulse, House, Plane, ReceiptText, Repeat, Shapes, Shirt, ShoppingBag, ShoppingCart, Tag, TrendingUp, Undo2, Utensils, WalletCards, type LucideIcon } from 'lucide-react';
import type { Category, Transaction } from '../api/types';

const saved: Record<string, LucideIcon> = {
  utensils: Utensils, 'heart-pulse': HeartPulse, house: House, car: Car, repeat: Repeat,
  'wallet-cards': WalletCards, 'trending-up': TrendingUp, shapes: Shapes,
};
// Custom categories have no icon, so common names in both languages pick one.
const named: Array<[RegExp, LucideIcon]> = [
  [/grocer|supermarket|хранит|супермаркет|пазар/i, ShoppingCart],
  [/din(e|ing)|restaurant|food|coffee|cafe|заведен|ресторант|храна|кафе/i, Utensils],
  [/travel|trip|flight|holiday|пътув|почив|самолет/i, Plane],
  [/hous|home|rent|жилищ|дом|наем/i, House],
  [/cloth|дрех/i, Shirt],
  [/shop|покупк/i, ShoppingBag],
  [/transport|car|fuel|taxi|транспорт|кола|гориво|такси/i, Car],
  [/health|medic|doctor|pharma|здрав|лекар|аптек/i, HeartPulse],
  [/school|educat|course|училищ|образов|курс/i, GraduationCap],
  [/bill|utilit|сметк|ток|вода/i, ReceiptText],
];

const uncategorized = '#727e75';
export function categoryColor(category: Pick<Category, 'color'> | undefined): string {
  return category?.color ?? uncategorized;
}

export function EntryIcon({ item, category }: { item: Transaction; category: Category | undefined }) {
  const byKind = item.kind === 'transfer' ? ArrowLeftRight : item.isLending ? HandCoins
    : item.kind === 'reimbursement' || item.kind === 'refund' ? Undo2 : undefined;
  const byCategory = category && (saved[category.icon ?? ''] ?? named.find(([pattern]) => pattern.test(category.name))?.[1] ?? Tag);
  const Icon = byKind ?? byCategory ?? (item.destinationAccountId && !item.sourceAccountId ? ArrowDownLeft : ArrowUpRight);
  return <span className="ex-icon" aria-hidden="true" style={{ color: byKind ? undefined : categoryColor(category) }}><Icon/></span>;
}
