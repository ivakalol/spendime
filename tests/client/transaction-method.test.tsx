// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Account, Transaction } from '../../src/client/api/types';
import { keys } from '../../src/client/api/queries';
import { TransactionDialog, TransactionRow } from '../../src/client/pages/TransactionsPage';

const account: Account = { id: 'a', name: 'Revolut', kind: 'checking', currency: 'EUR', openingBalance: '0', currentBalance: '100', institution: null, color: null, icon: null, isArchived: false, createdAt: '', updatedAt: '' };
const transaction: Transaction = { id: 't', kind: 'expense', method: 'standard', sourceAccountId: 'a', destinationAccountId: null, categoryId: null, assetId: null, liabilityId: null, recurringRuleId: null, amount: '20.0000', currency: 'EUR', occurredAt: '2026-01-31T12:00:00Z', bankOccurredOn: '2026-01-31', bankSynced: true, description: 'ChatGPT subscription', merchant: 'OpenAI', amortizationStart: null, amortizationEnd: null, dailyImpact: null, voidedAt: null, voidReason: null, createdAt: '', updatedAt: '' };
function setup(overrides: Partial<Transaction> = {}, linkedExpense?: Transaction) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } });
  client.setQueryData([...keys.transactions,new URLSearchParams({kind:'expense',search:'',limit:'25',offset:'0',sort:'occurredAt',direction:'desc'}).toString()],{data:[transaction,{...transaction,id:'t2',description:'Trip dinner'}],meta:{total:2}});
  const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation((url) => Promise.resolve(new Response(JSON.stringify({ data: String(url).includes('?') ? [transaction,{...transaction,id:'t2',description:'Trip dinner'}] : transaction, meta: {total:1} }), { status: 200 })));
  render(<QueryClientProvider client={client}><TransactionDialog linkedExpense={linkedExpense} markReceived={Boolean(linkedExpense)} transaction={{ ...transaction, ...overrides }} accounts={[account, { ...account, id: 'cash', name: 'Cash', kind: 'cash' }, { ...account, id: 'usd', name: 'USD account', currency: 'USD' }]} categories={[]} timezone="Europe/Sofia" onClose={vi.fn()} /></QueryClientProvider>);
  return fetchMock;
}
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
async function save(fetchMock: ReturnType<typeof setup>) {
  await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(true));
  const patches = fetchMock.mock.calls.filter(([, init]) => init?.method === 'PATCH');
  expect(patches).toHaveLength(1);
  return JSON.parse(String(patches[0]?.[1]?.body));
}
describe('editing expense treatment', () => {
  it('lets the user confirm a bank credit correction from the editor', async () => {
    const fetchMock = setup({kind:'income',sourceAccountId:null,destinationAccountId:'a'});
    await userEvent.click(screen.getByRole('button', {name:'Change bank direction'}));
    expect(screen.getByText('+€20.00 → −€20.00')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', {name:'Change to debit (expense)'}));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      '/api/transactions/t/bank-direction',
      expect.objectContaining({method:'PATCH', body:JSON.stringify({direction:'debit'})}),
    ));
  });

  it('marks an existing bank payment as money lent, keeping its account and amount', async () => {
    const fetchMock = setup({categoryId:'food'});
    await userEvent.selectOptions(screen.getByLabelText('Expense type'),'lending');
    expect(screen.queryByLabelText('Category')).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Who owes you?'),'Alex');
    const {fireEvent} = await import('@testing-library/react');
    fireEvent.change(screen.getByLabelText('Expected back by'),{target:{value:'2026-12-15'}});
    expect(await save(fetchMock)).toMatchObject({kind:'expense',isLending:true,loanBorrower:'Alex',loanDueOn:'2026-12-15',amount:'20.00',sourceAccountId:'a',destinationAccountId:null,categoryId:null,method:'standard'});
  });
  it('shows the remaining balance and repayment status on a loan', () => {
    render(<TransactionRow initiallyOpen item={{...transaction,isLending:true,loanBorrower:'Alex',amount:'100',reimbursedAmount:'40',outstandingAmount:'60'}} timezone="Europe/Sofia" accounts={[account]} categories={[]} onVoid={vi.fn()} onReimburse={vi.fn()}/>);
    expect(screen.getByText('Money lent to Alex')).toBeInTheDocument();
    expect(screen.getByText('Partly repaid')).toBeInTheDocument();
    expect(screen.getByText('Still owed to you')).toBeInTheDocument();
    expect(screen.getByRole('button',{name:'Link repayment'})).toBeInTheDocument();
  });
  it('clears loan details when correcting a loan back to ordinary spending', async () => {
    const fetchMock = setup({isLending:true,loanBorrower:'Alex',loanDueOn:'2026-12-15'});
    await userEvent.selectOptions(screen.getByLabelText('Expense type'),'standard');
    expect(await save(fetchMock)).toMatchObject({isLending:false,loanBorrower:null,loanDueOn:null});
  });
  it('shows Happy as a 20 euro personal expense while preserving the paid and returned amounts', () => {
    render(<TransactionRow item={{ ...transaction, description: 'Happy', amount: '100', netExpenseAmount: '20', reimbursedAmount: '80' }} timezone="Europe/Sofia" accounts={[account]} categories={[]} onVoid={vi.fn()} />);
    expect(screen.getByText('Happy')).toBeInTheDocument();
    expect(screen.getByText('−€20.00')).toBeInTheDocument();
    expect(screen.getByText('Paid €100.00 · received back €80.00')).toBeInTheDocument();
  });
  it('reclassifies imported income as money paid back without adding another entry', async () => {
    const fetchMock = setup({ kind: 'income', sourceAccountId: null, destinationAccountId: 'a' });
    await userEvent.selectOptions(screen.getByLabelText('Money received as'), 'reimbursement');
    expect(screen.getByText(/No new bank movement is created/)).toBeInTheDocument();
    expect(screen.getByRole('button',{name:'Save changes'})).toBeDisabled();
    await userEvent.selectOptions(screen.getByLabelText('Money back for'),'t');
    expect(await save(fetchMock)).toMatchObject({ kind: 'reimbursement', amount: '20.00', sourceAccountId: null, destinationAccountId: 'a', originalTransactionId: 't' });
  });
  it('pairs an existing bank credit selected from an expense without creating a transaction', async () => {
    const fetchMock = setup({id:'incoming',kind:'income',sourceAccountId:null,destinationAccountId:'a'},transaction);
    expect(screen.getByLabelText('Returned for this expense')).toHaveValue('20.00');
    expect(screen.queryByLabelText('Category')).not.toBeInTheDocument();
    const body = await save(fetchMock);
    expect(body).toEqual({expenseId:'t',amount:'20.00'});
    expect(fetchMock.mock.calls.some(([,init])=>init?.method==='POST')).toBe(false);
    expect(fetchMock.mock.calls.find(([,init])=>init?.method==='PATCH')?.[0]).toBe('/api/transactions/incoming/repayment');
  });
  it('applies 5 of a 15 credit to a 10 purchase, leaving 10 for another purchase', async () => {
    const mock = setup({id:'incoming',kind:'income',amount:'15',sourceAccountId:null,destinationAccountId:'a'}, {...transaction,amount:'10'});
    const field = screen.getByLabelText('Returned for this expense');
    expect(field).toHaveValue('10.00');
    await userEvent.clear(field);
    await userEvent.type(field,'5');
    expect(screen.getByText('Left to allocate: €10.00')).toBeInTheDocument();
    expect(await save(mock)).toEqual({expenseId:'t',amount:'5'});
  });
  it('limits the second expense to the unused amount', async () => {
    const mock = setup({id:'incoming',kind:'reimbursement',amount:'15',availableRepayment:'10',sourceAccountId:null,destinationAccountId:'a'},transaction);
    const field = screen.getByLabelText('Returned for this expense');
    expect(field).toHaveValue('10.00');
    await userEvent.clear(field);
    await userEvent.type(field,'11');
    expect(screen.getByRole('button',{name:'Save changes'})).toBeDisabled();
    await userEvent.clear(field);
    await userEvent.type(field,'10');
    expect(await save(mock)).toEqual({expenseId:'t',amount:'10'});
  });
  it('shows the remaining credit in transaction history', () => {
    render(<TransactionRow item={{...transaction,kind:'reimbursement',amount:'15',availableRepayment:'10',reimbursementAllocations:[{expenseId:'meal',amount:'5'}],sourceAccountId:null,destinationAccountId:'a'}} timezone="Europe/Sofia" accounts={[account]} categories={[]} onVoid={vi.fn()} />);
    expect(screen.getByText('Left to allocate: €10.00')).toBeInTheDocument();
  });
  it('allocates one imported transfer across two expenses', async () => {
    const fetchMock = setup({kind:'income',sourceAccountId:null,destinationAccountId:'a'});
    await userEvent.selectOptions(screen.getByLabelText('Money received as'),'reimbursement');
    await userEvent.selectOptions(screen.getByLabelText('What does this repayment cover?'),'several');
    const { fireEvent } = await import('@testing-library/react');
    fireEvent.change(screen.getByLabelText('Returned for this expense'),{target:{value:'10'}});
    await userEvent.selectOptions(screen.getByLabelText('Money back for'),'t');
    await userEvent.click(screen.getByRole('button',{name:'Add another expense'}));
    await userEvent.selectOptions(screen.getAllByLabelText('Money back for')[1]!,'t2');
    expect(screen.getByText('Left to allocate: €0.00')).toBeInTheDocument();
    expect(screen.queryByLabelText('Category')).not.toBeInTheDocument();
    expect(await save(fetchMock)).toMatchObject({kind:'reimbursement',originalTransactionId:null,reimbursementAllocations:[{expenseId:'t',amount:'10'},{expenseId:'t2',amount:'10.0000'}]});
  });
  it('turns a bank withdrawal into a transfer to cash', async () => {
    const fetchMock = setup({ categoryId: 'food', description: 'Cash withdrawal' });
    await userEvent.selectOptions(screen.getByLabelText('Expense type'), 'transfer');
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled();
    expect(screen.queryByLabelText(/^Category/)).not.toBeInTheDocument();
    const destination = screen.getByLabelText(/^To account/);
    expect(destination).not.toHaveTextContent('Revolut');
    expect(destination).not.toHaveTextContent('USD account');
    await userEvent.selectOptions(destination, 'cash');
    expect(await save(fetchMock)).toMatchObject({ kind: 'transfer', method: 'standard', amount: '20.00', sourceAccountId: 'a', destinationAccountId: 'cash', categoryId: null, recurringRuleId: null, amortizationStart: null, amortizationEnd: null });
  });
  it('clears spread dates and schedule links when switching to transfer', async () => {
    const fetchMock = setup({ method: 'amortized', amortizationStart: '2026-01-31', amortizationEnd: '2026-03-01' });
    await userEvent.selectOptions(screen.getByLabelText('Expense type'), 'transfer');
    expect(screen.queryByLabelText('Use starts')).not.toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText(/^To account/), 'cash');
    const body = await save(fetchMock);
    expect(body.amortizationStart).toBeNull();
    expect(body.amortizationEnd).toBeNull();
    expect(body.paymentSchedule).toBeUndefined();
  });
  it('lets the user switch back to expense before saving', async () => {
    const fetchMock = setup();
    await userEvent.selectOptions(screen.getByLabelText('Expense type'), 'transfer');
    await userEvent.selectOptions(screen.getByLabelText('Expense type'), 'standard');
    expect(screen.queryByLabelText(/^To account/)).not.toBeInTheDocument();
    expect(await save(fetchMock)).toMatchObject({ kind: 'expense', destinationAccountId: null });
  });
  it('converts a bank expense to spread cost while keeping its amount and account', async () => {
    const fetchMock = setup();
    await userEvent.selectOptions(screen.getByLabelText('Expense type'), 'amortized');
    expect(screen.getByLabelText('Use starts')).toHaveValue('2026-01-31');
    const body = await save(fetchMock);
    expect(body).toMatchObject({ kind: 'expense', method: 'amortized', amount: '20.00', sourceAccountId: 'a', recurringRuleId: null, amortizationStart: '2026-01-31', amortizationEnd: '2026-03-01' });
    expect(body.paymentSchedule).toBeUndefined();
  });
  it('creates a monthly regular payment and links the existing charge in one request', async () => {
    const fetchMock = setup();
    await userEvent.selectOptions(screen.getByLabelText('Expense type'), 'recurring');
    expect(screen.getByLabelText(/^Next payment/)).toHaveValue('2026-02-28');
    const body = await save(fetchMock);
    expect(body).toMatchObject({ method: 'recurring', amount: '20.00', sourceAccountId: 'a', amortizationStart: null, amortizationEnd: null, paymentSchedule: { name: 'ChatGPT subscription', intervalCount: 1, intervalUnit: 'month', startsOn: '2026-01-31', nextDueOn: '2026-02-28' } });
  });
  it('clears spread dates when returning to ordinary expense', async () => {
    const fetchMock = setup({ method: 'amortized', amortizationStart: '2026-01-31', amortizationEnd: '2026-03-01' });
    await userEvent.selectOptions(screen.getByLabelText('Expense type'), 'standard');
    expect(screen.queryByLabelText('Use starts')).not.toBeInTheDocument();
    expect(await save(fetchMock)).toMatchObject({ method: 'standard', amortizationStart: null, amortizationEnd: null });
  });
  it('does not create another schedule when editing an already linked payment', async () => {
    const fetchMock = setup({ method: 'recurring', recurringRuleId: 'r' });
    expect(screen.queryByLabelText('Payment name')).not.toBeInTheDocument();
    const body = await save(fetchMock);
    expect(body.recurringRuleId).toBe('r');
    expect(body.paymentSchedule).toBeUndefined();
  });
  it('blocks reversed spread dates and a next payment before the recorded charge', async () => {
    setup();
    await userEvent.selectOptions(screen.getByLabelText('Expense type'), 'amortized');
    await userEvent.clear(screen.getByLabelText(/^Use ends/));
    await userEvent.type(screen.getByLabelText(/^Use ends/), '2026-01-01');
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled();
    await userEvent.selectOptions(screen.getByLabelText('Expense type'), 'recurring');
    await userEvent.clear(screen.getByLabelText(/^Next payment/));
    await userEvent.type(screen.getByLabelText(/^Next payment/), '2026-01-31');
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled();
  });
  it('shows a save failure and preserves the conversion for retry', async () => {
    const fetchMock = setup();
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ error: { message: 'Could not save payment' } }), { status: 409 }));
    await userEvent.selectOptions(screen.getByLabelText('Expense type'), 'recurring');
    await save(fetchMock);
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save payment');
    expect(screen.getByLabelText('Expense type')).toHaveValue('recurring');
  });
});
