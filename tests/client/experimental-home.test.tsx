// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { DashboardData } from '../../src/client/api/types';
import { chartPoints } from '../../src/client/ExperimentalHome';
import { InterfaceProvider } from '../../src/client/newInterface/Interface';
import DashboardPage, { shiftRange, sixMonthWindow } from '../../src/client/pages/DashboardPage';

const useDashboard = vi.fn(), useTransactions = vi.fn();
vi.mock('../../src/client/api/queries', () => ({
  useMe: () => ({ data: { baseCurrency: 'EUR', timezone: 'UTC', onboardingCompletedAt: '2026-01-01' } }),
  useAccounts: () => ({ data: [{ id: 'wallet', name: 'Wallet' }] }),
  useCategories: () => ({ data: [{ id: 'food', name: 'Food', kind: 'expense', color: '#F97316', icon: 'utensils', isSystem: true }] }),
  useDashboard: (...args: unknown[]) => useDashboard(...args),
  useTransactions: (...args: unknown[]) => useTransactions(...args),
  useSavePreferences: () => ({ mutate: vi.fn() }),
}));
vi.mock('../../src/client/pages/AccountsPage', () => ({ AccountDialog: () => null }));
vi.mock('recharts', () => ({ ResponsiveContainer: ({ children }: any) => children, AreaChart: ({ children }: any) => children, Area: () => null, CartesianGrid: () => null, XAxis: () => null, YAxis: () => null, Tooltip: () => null, PieChart: ({ children }: any) => children, Pie: () => null, Cell: () => null }));

const row = (day: string, balance: string) => ({ currency: 'EUR', day, balance });
function dashboard(trends: object, extra: object = {}) {
  return {
    bounds: { startLocal: '2026-10-01', endLocalExclusive: '2026-11-01', timezone: 'UTC' }, comparisonBounds: { startLocal: '2026-09-01', endLocalExclusive: '2026-10-01' },
    cashFlow: [], previousCashFlow: [], balanceTotals: [{ currency: 'EUR', balance: '250.0000' }, { currency: 'USD', balance: '40.0000' }],
    assetSummary: [], liabilitySummary: [], moneyLent: [], accountBalances: [], recentTransactions: [], spendingByCategory: [], utilityImpact: [],
    trends: { history: [], lent: [], actualCashFlow: [], utilityImpact: [], ...trends }, ...extra,
  } as unknown as DashboardData;
}
const open = () => render(<MemoryRouter><InterfaceProvider userId="alex"><DashboardPage/></InterfaceProvider></MemoryRouter>);

beforeEach(() => {
  vi.setSystemTime(new Date('2026-10-04T15:30:00Z'));
  HTMLElement.prototype.setPointerCapture = vi.fn();
  useTransactions.mockReturnValue({ data: { data: [], meta: { total: 0 } }, isSuccess: true, isError: false, isPending: false });
});
afterEach(() => { cleanup(); vi.useRealTimers(); localStorage.clear(); });

it('carries balances between movements and never invents one before tracking began', () => {
  const data = dashboard({ history: [row('2026-10-02', '100.0000'), row('2026-10-04', '90.5000')], lent: [{ currency: 'EUR', day: '2026-10-03', amount: '10.0000' }] });
  const points = chartPoints(data, 'EUR', { from: '2026-10-01', to: '2026-10-31' }, 0, '2026-10-04T15:30');
  expect(points.map(point => [point.from, point.value, point.owed])).toEqual([
    ['2026-10-02', '100.0000', undefined], ['2026-10-03', '100.0000', '10.0000'], ['2026-10-04', '90.5000', '10.0000'],
  ]);
  expect(chartPoints(data, 'USD', { from: '2026-10-01', to: '2026-10-31' }, 0, '2026-10-04T15:30')).toEqual([]);
});

it('steps by hour for one day and by month for long ranges, with exact sums', () => {
  const hours = chartPoints(dashboard({ history: [row('2026-10-04T00', '100.0000'), row('2026-10-04T09', '80.0000')] }), 'EUR', { from: '2026-10-04', to: '2026-10-04' }, 0, '2026-10-04T10:30');
  expect(hours).toHaveLength(11);
  expect([hours[8]!.value, hours[9]!.value, hours[10]!.value]).toEqual(['100.0000', '80.0000', '80.0000']);
  const spent = (day: string, actualSpending: string) => ({ currency: 'EUR', bucketStartLocal: day + ' 00:00:00', actualSpending, actualIncome: '0' });
  const months = chartPoints(dashboard({ actualCashFlow: [spent('2026-05-31', '0.1'), spent('2026-06-01', '0.2'), spent('2026-06-30', '0.1')] }), 'EUR', { from: '2026-05-10', to: '2026-10-04' }, 1, '2026-10-04T10:30');
  expect(months.map(point => [point.from, point.to, point.value])).toEqual([
    ['2026-05-10', '2026-05-31', '0.1000'], ['2026-06-01', '2026-06-30', '0.3000'], ['2026-07-01', '2026-07-31', '0.0000'],
    ['2026-08-01', '2026-08-31', '0.0000'], ['2026-09-01', '2026-09-30', '0.0000'], ['2026-10-01', '2026-10-04', '0.0000'],
  ]);
});

it('moves six-month and chosen ranges without passing today', () => {
  expect(sixMonthWindow(0, '2026-10-04')).toEqual({ from: '2026-05-01', to: '2026-10-04' });
  expect(sixMonthWindow(1, '2026-10-04')).toEqual({ from: '2025-11-01', to: '2026-04-30' });
  expect(shiftRange({ from: '2026-09-01', to: '2026-09-10' }, -1, '2026-10-04')).toEqual({ from: '2026-08-22', to: '2026-08-31' });
  expect(shiftRange({ from: '2026-09-25', to: '2026-10-01' }, 1, '2026-10-04')).toEqual({ from: '2026-10-02', to: '2026-10-04' });
});

it('labels the chart, reads values by keyboard, lists them and hides zero positions', () => {
  useDashboard.mockReturnValue({ data: dashboard({ history: [row('2026-10-01', '100.0000'), row('2026-10-03', '250.0000')] }, { moneyLent: [{ currency: 'EUR', outstandingAmount: '80.0000' }], assetSummary: [{ currency: 'EUR', currentValue: '0.0000' }] }), isPending: false });
  open();
  expect(screen.getByRole('link', { name: /Owed to you/ })).toHaveTextContent('€80.00');
  expect(screen.queryByRole('link', { name: /You owe/ })).toBeNull();
  const chart = screen.getByRole('slider', { name: 'Balance' });
  expect(chart).toHaveTextContent('€250.00€100.00');
  fireEvent.keyDown(chart, { key: 'Home' });
  expect(chart).toHaveAttribute('aria-valuetext', 'October 1, 2026 · €100.00');
  fireEvent.keyDown(chart, { key: 'Escape' });
  fireEvent.click(screen.getByRole('button', { name: 'Explore' }));
  expect(within(screen.getByRole('dialog')).getAllByRole('definition')).toHaveLength(4);
});

it('keeps the chosen currency and view while another period loads', () => {
  useDashboard.mockReturnValue({ data: dashboard({ history: [row('2026-10-01', '100.0000')] }), isPending: false });
  const view = open();
  fireEvent.click(screen.getByRole('button', { name: /USD/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Spending' }));
  useDashboard.mockReturnValue({ data: dashboard({}), isPending: false, isPlaceholderData: true });
  fireEvent.click(screen.getByRole('button', { name: '6 mo' }));
  expect(useDashboard).toHaveBeenLastCalledWith('custom', undefined, '2026-05-01', '2026-10-04', true);
  expect(screen.getByText('Loading…')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Spending' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByText('$40.00')).toBeVisible();
  view.unmount();
});

it('chooses custom dates in a dialog and rejects a reversed range', () => {
  useDashboard.mockReturnValue({ data: dashboard({}), isPending: false });
  open();
  fireEvent.click(screen.getByRole('button', { name: /Oct 1/ }));
  const dialog = within(screen.getByRole('dialog', { name: 'Choose dates' }));
  fireEvent.change(dialog.getByLabelText(/From date/), { target: { value: '2026-09-20' } });
  fireEvent.change(dialog.getByLabelText(/Through date/), { target: { value: '2026-09-10' } });
  expect(dialog.getByRole('button', { name: 'Show period' })).toBeDisabled();
  expect(dialog.getByRole('alert')).toHaveTextContent('Start with the earlier date.');
  fireEvent.change(dialog.getByLabelText(/Through date/), { target: { value: '2026-09-25' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Show period' }));
  expect(useDashboard).toHaveBeenLastCalledWith('custom', undefined, '2026-09-20', '2026-09-25', true);
  fireEvent.click(screen.getByRole('button', { name: 'Previous period' }));
  expect(useDashboard).toHaveBeenLastCalledWith('custom', undefined, '2026-09-14', '2026-09-19', true);
});
