// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { keys } from '../../src/client/api/queries';
import { AppShell } from '../../src/client/components/AppShell';
import { LanguageProvider } from '../../src/client/i18n';
import SettingsPage from '../../src/client/pages/SettingsPage';
import TransactionsPage from '../../src/client/pages/TransactionsPage';
import RecurringPage from '../../src/client/pages/RecurringPage';
import LiabilitiesPage from '../../src/client/pages/LiabilitiesPage';

const preference = 'spendime.interface.alex';
const account = { id: 'wallet', name: 'Wallet', currency: 'EUR', isArchived: false };
function mount(route = '/app/settings', id = 'alex') {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  client.setQueryData(keys.me, { id, displayName: 'Alex', baseCurrency: 'EUR', timezone: 'UTC', bankingAccess: false });
  for (const archived of [true,false]) {
    client.setQueryData([...keys.accounts, archived], [account, { ...account, id:'reserve',name:'Reserve' }]);
    client.setQueryData([...keys.categories, archived], []);
    client.setQueryData([...keys.assets, archived], []);
    client.setQueryData([...keys.liabilities, archived], [{id:'loan',name:'Student loan',currency:'EUR',status:'active',outstandingBalance:'100',originalPrincipal:'200',annualInterestRate:'3'}]);
  }
  client.setQueryData([...keys.recurring,true], [{id:'rule',name:'Phone bill',currency:'EUR',amount:'15',intervalUnit:'month',intervalCount:1,nextDueOn:'2026-12-10',isActive:true}]);
  client.setQueryData(keys.events, []);
  return render(<LanguageProvider><QueryClientProvider client={client}><MemoryRouter initialEntries={[route]}>
    <Routes><Route path="/app" element={<AppShell/>}>
      <Route path="settings" element={<SettingsPage/>}/>
      <Route path="transactions" element={<TransactionsPage/>}/>
      <Route path="recurring" element={<RecurringPage/>}/>
      <Route path="liabilities" element={<LiabilitiesPage/>}/>
    </Route></Routes>
  </MemoryRouter></QueryClientProvider></LanguageProvider>);
}

beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); localStorage.clear(); document.documentElement.lang = ''; });

it('defaults to Classic, switches without saving or resetting pending edits, and isolates users', () => {
  const fetch = vi.spyOn(globalThis, 'fetch');
  const first = mount();
  expect(screen.getByLabelText('Classic')).toBeChecked();
  fireEvent.click(screen.getByRole('switch'));
  fireEvent.click(screen.getByLabelText('Experimental'));
  expect(screen.getByRole('switch')).toHaveAttribute('aria-checked','true');
  expect(screen.getByText('Project budgets')).toBeVisible();
  expect(screen.queryByText('Bank connections')).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
  first.unmount();
  const other = mount('/app/settings','other');
  expect(screen.getByLabelText('Classic')).toBeChecked();
  other.unmount();
  const again = mount();
  expect(screen.getByLabelText('Experimental')).toBeChecked();
  fireEvent.click(screen.getByLabelText('Classic'));
  again.unmount();
  mount();
  expect(screen.getByLabelText('Classic')).toBeChecked();
  expect(screen.queryByText('Project budgets')).toBeNull();
});

it('falls back safely and explains a temporary choice when storage is denied', () => {
  vi.spyOn(Storage.prototype,'getItem').mockImplementation(() => { throw new Error('denied'); });
  vi.spyOn(Storage.prototype,'setItem').mockImplementation(() => { throw new Error('denied'); });
  mount();
  expect(screen.getByLabelText('Classic')).toBeChecked();
  fireEvent.click(screen.getByLabelText('Experimental'));
  expect(screen.getByText(/Storage is unavailable/)).toBeVisible();
  expect(screen.getByLabelText('Experimental')).toBeChecked();
});

it('keeps advanced entries and validates a transfer before posting the exact amount', async () => {
  localStorage.setItem(preference,'experimental');
  const fetch = vi.spyOn(globalThis,'fetch').mockResolvedValue(Response.json({data:{id:'tx'}}));
  mount();
  fireEvent.click(screen.getByRole('button',{name:'Quick add'}));
  const dialog = within(screen.getByRole('dialog'));
  expect(within(dialog.getByLabelText('More entry types')).getAllByRole('option')).toHaveLength(7);
  fireEvent.click(dialog.getByRole('button',{name:'Transfer'}));
  fireEvent.change(dialog.getByLabelText('Amount'),{target:{value:'12.3401'}});
  for (const label of ['From account','To account']) fireEvent.change(dialog.getByLabelText(label),{target:{value:'wallet'}});
  expect(dialog.getByRole('button',{name:'Save entry'})).toBeDisabled();
  fireEvent.change(dialog.getByLabelText('To account'),{target:{value:'reserve'}});
  fireEvent.click(dialog.getByRole('button',{name:'Save entry'}));
  await screen.findByText('Transaction saved');
  const post = fetch.mock.calls.find(([,init]) => init?.method === 'POST');
  expect(post?.[0]).toBe('/api/transactions');
  expect(JSON.parse(String(post?.[1]?.body))).toMatchObject({
    kind:'transfer',sourceAccountId:'wallet',destinationAccountId:'reserve',amount:'12.3401',currency:'EUR',
  });
});

it('carries filters into the ledger, exposes actions on demand and clears the query', async () => {
  localStorage.setItem(preference,'experimental');
  const fetch = vi.spyOn(globalThis,'fetch').mockImplementation(async () => Response.json({
    data:[{id:'one',description:'Food shop',kind:'expense',amount:'5',currency:'EUR',sourceAccountId:'wallet',occurredAt:'2026-10-04T12:00:00Z'}],meta:{total:1},
  }));
  mount('/app/transactions?account=wallet&from=2026-10-01&to=2026-10-04');
  const toggle = await screen.findByRole('button',{name:'Actions for Food shop'});
  const params = () => new URL(String(fetch.mock.calls.at(-1)?.[0]),'http://localhost').searchParams;
  expect(params().get('accountId')).toBe('wallet');
  expect(params().get('to')).toBe('2026-10-05T00:00:00.000Z');
  expect(screen.queryByRole('button',{name:'Edit transaction'})).toBeNull();
  fireEvent.click(toggle);
  expect(screen.getByRole('button',{name:'Edit transaction'})).toBeVisible();
  fireEvent.click(screen.getByRole('button',{name:'Clear filters'}));
  await waitFor(() => expect(params().has('accountId')).toBe(false));
  expect(params().has('to')).toBe(false);
});

it.each([['recurring','Add schedule'],['liabilities','Add debt']])('can add to a populated %s list', (route, action) => {
  localStorage.setItem(preference,'experimental');
  mount('/app/' + route);
  expect(screen.getByRole('button',{name:'Manage'})).toBeVisible();
  fireEvent.click(screen.getByRole('button',{name:action}));
  expect(screen.getByRole('dialog')).toBeVisible();
});
