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
    client.setQueryData([...keys.categories, archived], [
      { id:'food', name:'Food', kind:'expense' }, { id:'salary', name:'Salary', kind:'income' },
    ]);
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
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); localStorage.clear(); document.documentElement.lang = ''; });

it('defaults to New, switches without saving or resetting pending edits, and isolates users', () => {
  const fetch = vi.spyOn(globalThis, 'fetch');
  const first = mount();
  expect(screen.getByLabelText('New')).toBeChecked();
  fireEvent.click(screen.getByRole('switch'));
  fireEvent.click(screen.getByLabelText('Old'));
  expect(screen.getByRole('switch')).toHaveAttribute('aria-checked','true');
  expect(localStorage.getItem(preference)).toBe('old');
  expect(screen.queryByText('Project budgets')).toBeNull();
  expect(screen.queryByText('Bank connections')).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
  first.unmount();
  const other = mount('/app/settings','other');
  expect(screen.getByLabelText('New')).toBeChecked();
  other.unmount();
  const again = mount();
  expect(screen.getByLabelText('Old')).toBeChecked();
  fireEvent.click(screen.getByLabelText('New'));
  again.unmount();
  mount();
  expect(screen.getByLabelText('New')).toBeChecked();
  expect(localStorage.getItem(preference)).toBe('new');
  expect(screen.getByText('Project budgets')).toBeVisible();
});

it.each([['classic','Old'],['experimental','New'],['old','Old'],['new','New'],['unknown','New']])(
  'reads %s as %s without overwriting a saved preference', (saved, label) => {
    localStorage.setItem(preference, saved);
    mount();
    expect(screen.getByLabelText(label)).toBeChecked();
    expect(localStorage.getItem(preference)).toBe(saved);
  },
);

it('falls back safely and explains a temporary choice when storage is denied', () => {
  vi.spyOn(Storage.prototype,'getItem').mockImplementation(() => { throw new Error('denied'); });
  vi.spyOn(Storage.prototype,'setItem').mockImplementation(() => { throw new Error('denied'); });
  mount();
  expect(screen.getByLabelText('New')).toBeChecked();
  fireEvent.click(screen.getByLabelText('Old'));
  expect(screen.getByText(/Storage is unavailable/)).toBeVisible();
  expect(screen.getByLabelText('Old')).toBeChecked();
});

it('keeps advanced entries and validates a transfer before posting the exact amount', async () => {
  localStorage.setItem(preference,'experimental');
  const fetch = vi.spyOn(globalThis,'fetch').mockResolvedValue(Response.json({data:{id:'tx'}}));
  mount();
  fireEvent.click(screen.getByRole('button',{name:'Quick add'}));
  const dialog = within(screen.getByRole('dialog'));
  const more = dialog.getByRole('button',{name:'More entry types'});
  expect(more).toHaveAttribute('aria-expanded','false');
  fireEvent.click(more);
  expect(more).toHaveAttribute('aria-expanded','true');
  for (const name of ['Paid back','Money lent','Refund','Spread cost','Asset buy','Debt payment']) {
    expect(dialog.getByRole('button',{name})).toBeVisible();
  }
  fireEvent.click(dialog.getByRole('button',{name:'Money lent'}));
  expect(more).toHaveAttribute('aria-expanded','false');
  expect(more).toHaveTextContent('Money lent');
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

it('categorizes from filtered Activity and refreshes the results without losing filters', async () => {
  let assigned: unknown;
  let params = new URLSearchParams();
  vi.spyOn(globalThis,'fetch').mockImplementation(async (url, init) => {
    if (url === '/api/transactions/bulk-assign') {
      assigned = JSON.parse(String(init?.body));
      return new Response(null, {status:204});
    }
    params = new URL(String(url),'http://localhost').searchParams;
    const data = assigned ? [] : [{id:'one',description:'Food shop',kind:'expense',amount:'5',currency:'EUR',
      categoryId:null,sourceAccountId:'wallet',occurredAt:'2026-10-04T12:00:00Z'}];
    return Response.json({data,meta:{total:data.length}});
  });
  mount('/app/transactions?account=wallet&from=2026-10-01');
  fireEvent.click(screen.getByRole('button',{name:'Uncategorized'}));
  fireEvent.change(screen.getByRole('searchbox'),{target:{value:'shop'}});
  await waitFor(() => expect(params.get('search')).toBe('shop'));
  fireEvent.click(await screen.findByRole('button',{name:'Set category for Food shop'}));
  const picker = within(screen.getByRole('dialog'));
  expect(picker.queryByRole('button',{name:'Salary'})).toBeNull();
  fireEvent.click(picker.getByRole('button',{name:'Food'}));
  await screen.findByText('No matching transactions.');
  expect(assigned).toEqual({action:'category',categoryId:'food',transactionIds:['one']});
  expect(Object.fromEntries(params)).toMatchObject({
    uncategorized:'true', search:'shop', accountId:'wallet', from:'2026-10-01T00:00:00.000Z',
  });
  expect(screen.queryByRole('button',{name:'Set category for Food shop'})).toBeNull();
});

it('keeps the original transaction controls in Old', async () => {
  localStorage.setItem(preference,'classic');
  vi.spyOn(globalThis,'fetch').mockResolvedValue(Response.json({
    data:[{id:'one',description:'Food shop',kind:'expense',amount:'5',currency:'EUR',sourceAccountId:'wallet',occurredAt:'2026-10-04T12:00:00Z'}],meta:{total:1},
  }));
  mount('/app/transactions');
  expect(await screen.findByRole('button',{name:'Edit transaction'})).toBeVisible();
  expect(screen.queryByRole('searchbox')).toBeNull();
  expect(screen.queryByRole('button',{name:'Uncategorized'})).toBeNull();
});

it('reveals the focused field above the sticky actions after a keyboard resize', () => {
  const viewport = Object.assign(new EventTarget(), { height:innerHeight, scale:1, offsetTop:0 });
  vi.stubGlobal('visualViewport', viewport);
  let resized: (() => void) | undefined;
  vi.stubGlobal('ResizeObserver', class {
    constructor(private callback: () => void) {}
    observe(element: Element) {
      if (element.matches('[data-modal-scroll]')) resized = this.callback;
    }
    disconnect() {}
  });
  mount();
  fireEvent.click(screen.getByRole('button',{name:'Quick add'}));
  const note = screen.getByPlaceholderText('What was this for?');
  const scroll = note.closest<HTMLElement>('[data-modal-scroll]')!;
  const actions = scroll.querySelector<HTMLElement>('.modal-actions')!;
  vi.spyOn(scroll,'getBoundingClientRect').mockReturnValue(new DOMRect(0,60,390,340));
  vi.spyOn(actions,'getBoundingClientRect').mockReturnValue(new DOMRect(0,340,390,60));
  vi.spyOn(note,'getBoundingClientRect').mockReturnValue(new DOMRect(0,550,390,48));
  note.focus();
  expect(scroll.scrollTop).toBe(0);
  viewport.height = 400;
  fireEvent.resize(window);
  expect(resized).toBeDefined();
  resized!();
  expect(598 - scroll.scrollTop).toBeLessThan(340);
});
