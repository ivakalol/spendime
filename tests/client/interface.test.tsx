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

const preference = 'spendime.interface.v2.alex';
const account = { id: 'wallet', name: 'Wallet', currency: 'EUR', isArchived: false };
function mount(route = '/app/settings', id = 'alex', profile = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  client.setQueryData(keys.me, { id, displayName: 'Alex', baseCurrency: 'EUR', timezone: 'UTC', bankingAccess: false, ...profile });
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

it.each(['classic','experimental','old','new','unknown'])('defaults to Experimental once for legacy %s', saved => {
  localStorage.setItem('spendime.interface.alex',saved);
  const first=mount();
  expect(screen.getByLabelText('Experimental')).toBeChecked();
  fireEvent.click(screen.getByRole('switch'));
  fireEvent.click(screen.getByLabelText('New'));
  expect(screen.getByRole('switch')).toHaveAttribute('aria-checked','true');
  expect(localStorage.getItem(preference)).toBe('new');
  first.unmount();
  const other=mount('/app/settings','other');
  expect(screen.getByLabelText('Experimental')).toBeChecked();
  other.unmount();
  mount();
  expect(screen.getByLabelText('New')).toBeChecked();
  fireEvent.click(screen.getByLabelText('Experimental'));
  expect(localStorage.getItem(preference)).toBe('experimental');
});

it('falls back safely and explains a temporary choice when storage is denied', () => {
  vi.spyOn(Storage.prototype,'getItem').mockImplementation(() => { throw new Error('denied'); });
  vi.spyOn(Storage.prototype,'setItem').mockImplementation(() => { throw new Error('denied'); });
  mount();
  expect(screen.getByLabelText('Experimental')).toBeChecked();
  fireEvent.click(screen.getByLabelText('New'));
  expect(screen.getByText(/Storage is unavailable/)).toBeVisible();
  expect(screen.getByLabelText('New')).toBeChecked();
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


it('groups Activity by day with server totals in Experimental and keeps New flat', async () => {
  const entry = { kind:'expense', currency:'EUR', sourceAccountId:'wallet', categoryId:'food' };
  const fetch = vi.spyOn(globalThis,'fetch').mockImplementation(async url => Response.json({
    data:[
      {...entry,id:'dinner',description:'Dinner',amount:'60',netExpenseAmount:'30',reimbursedAmount:'30',occurredAt:'2026-10-04T18:00:00Z'},
      {...entry,id:'bread',description:'Bread',amount:'2',netExpenseAmount:'2',occurredAt:'2026-10-04T08:00:00Z'},
      {...entry,id:'milk',description:'Milk',amount:'3',netExpenseAmount:'3',occurredAt:'2026-10-03T08:00:00Z'},
    ],
    meta:{total:3,...(String(url).includes('dayTotals=true')?{days:[{day:'2026-10-04',currency:'EUR',amount:'-62.0000'},{day:'2026-10-03',currency:'EUR',amount:'-9.0000'}]}:{})},
  }));
  const first = mount('/app/transactions');
  const days = (await screen.findAllByRole('heading',{level:2})).map(heading => heading.textContent);
  // The older day continues on the next page, so its total exceeds the visible entry.
  expect(days).toEqual(['Oct 4, 2026−€62.00','Oct 3, 2026−€9.00']);
  expect(screen.getByText('−€60.00')).toBeVisible();
  expect(screen.getByText('Your share: €30.00')).toBeVisible();
  fireEvent.change(screen.getByLabelText('Sort transactions'),{target:{value:'amount'}});
  await waitFor(() => expect(String(fetch.mock.calls.at(-1)?.[0])).toContain('sort=amount'));
  expect(String(fetch.mock.calls.at(-1)?.[0])).not.toContain('dayTotals');
  first.unmount();
  localStorage.setItem(preference,'new');
  mount('/app/transactions');
  expect(await screen.findByText('Paid €60.00 · received back €30.00')).toBeVisible();
  expect(screen.queryByRole('heading',{level:2,name:/Oct 4/})).toBeNull();
});

it('pairs bank transfers between different currencies from the entry itself', async () => {
  let paired: unknown;
  const row = { currency:'EUR', occurredOn:'2026-10-04', merchant:null };
  vi.spyOn(globalThis,'fetch').mockImplementation(async (url, init) => {
    if (String(url).endsWith('/transfers/candidates')) return Response.json({data:[
      {...row,id:'sent',ledgerId:'one',direction:'debit',amount:'30',accountName:'EUR bank'},
      {...row,id:'got',ledgerId:'two',direction:'credit',amount:'60',currency:'USD',accountName:'USD bank'},
    ]});
    if (init?.method === 'POST') { paired = JSON.parse(String(init.body)); return Response.json({data:{}}); }
    return Response.json({data:[{id:'one',description:'Own transfer',kind:'expense',amount:'30',currency:'EUR',bankSynced:true,
      categoryId:'food',sourceAccountId:'wallet',occurredAt:'2026-10-04T12:00:00Z'}],meta:{total:1}});
  });
  mount('/app/transactions','alex',{bankingAccess:true,bankingEnabled:true});
  fireEvent.click(await screen.findByRole('button',{name:'Actions for Own transfer'}));
  fireEvent.click(await screen.findByText('Between your accounts?'));
  expect(screen.getByRole('button',{name:'Pair transfer'})).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Money received'),{target:{value:'got'}});
  expect(screen.getByText(/Both original amounts stay/)).toBeVisible();
  expect(screen.queryByText(/Record transfer fee/)).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Pair transfer'}));
  await waitFor(() => expect(paired).toEqual({debitId:'sent',creditId:'got'}));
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
