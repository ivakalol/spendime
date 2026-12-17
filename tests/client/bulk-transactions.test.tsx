// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { keys } from '../../src/client/api/queries';
import TransactionsPage from '../../src/client/pages/TransactionsPage';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('assigns expenses from separate pages to one event and offers compatible categories for a mixed selection', async () => {
  const entry = { kind: 'expense', amount: '45', currency: 'EUR', occurredAt: '2026-11-19T12:00:00Z', sourceAccountId: 'cash' };
  const dinner = { ...entry, id: 'dinner', description: 'Dinner' };
  const taxi = { ...entry, id: 'taxi', description: 'Taxi' };
  const income = { ...entry, id: 'income', description: 'Payday', kind: 'income', sourceAccountId: null, destinationAccountId: 'cash' };
  const transfer = { ...entry, id: 'transfer', description: 'Own transfer', kind: 'transfer', destinationAccountId: 'savings' };
  const requests: unknown[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (resource, options) => {
    const url = new URL(String(resource), 'http://localhost');
    if (url.pathname === '/api/transactions/bulk-assign' && options?.method === 'POST') {
      requests.push(JSON.parse(String(options.body)));
      return new Response(null, { status: 204 });
    }
    if (url.pathname === '/api/events') return Response.json({ data: [{ id: 'trip', name: 'Serbia trip' }] });
    if (url.pathname === '/api/transactions') return Response.json({
      data: url.searchParams.get('offset') === '25' ? [taxi, transfer] : [dinner, income], meta: { total: 27 },
    });
    throw new Error(`Unexpected request ${url.pathname}`);
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(keys.me, { timezone: 'UTC', baseCurrency: 'EUR' });
  client.setQueryData([...keys.accounts, true], [{ id: 'cash', name: 'Cash' }]);
  client.setQueryData([...keys.categories, true], [
    { id: 'food', name: 'Food', kind: 'expense', isArchived: false },
    { id: 'shared', name: 'Shared', kind: 'both', isArchived: false },
    { id: 'old', name: 'Old', kind: 'both', isArchived: true },
  ]);
  const user = userEvent.setup();
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/app/transactions']}>
    <TransactionsPage />
  </MemoryRouter></QueryClientProvider>);

  await user.click(await screen.findByRole('button', { name: 'Select transactions' }));
  await user.click(screen.getByRole('checkbox', { name: 'Select transaction Dinner' }));
  await user.click(screen.getByRole('button', { name: 'Next' }));
  expect(await screen.findByRole('checkbox', { name: 'Select transaction Own transfer' })).toBeDisabled();
  await user.click(screen.getByRole('button', { name: 'Select page' }));
  expect(screen.getByText('2 selected')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Assign to event' }));
  const eventDialog = screen.getByRole('dialog');
  await user.selectOptions(await within(eventDialog).findByLabelText('Event'), 'trip');
  await user.click(within(eventDialog).getByRole('button', { name: 'Apply to selection' }));
  expect(await screen.findByText('2 updated')).toBeInTheDocument();
  expect(requests).toEqual([{ action: 'event', transactionIds: ['dinner', 'taxi'], eventId: 'trip' }]);

  await user.click(await screen.findByRole('button', { name: 'Select transactions' }));
  await user.click(screen.getByRole('button', { name: 'Select page' }));
  expect(screen.getByRole('button', { name: 'Assign to event' })).toBeDisabled();
  await user.click(screen.getByRole('button', { name: 'Set category' }));
  const categoryDialog = screen.getByRole('dialog');
  const category = await within(categoryDialog).findByLabelText('Category');
  expect(within(category).queryByRole('option', { name: 'Food' })).not.toBeInTheDocument();
  expect(within(category).queryByRole('option', { name: 'Old' })).not.toBeInTheDocument();
  await user.selectOptions(category, 'shared');
  await user.click(within(categoryDialog).getByRole('button', { name: 'Apply to selection' }));
  expect(await screen.findByText('2 updated')).toBeInTheDocument();
  expect(requests[1]).toEqual({ action: 'category', transactionIds: ['dinner', 'income'], categoryId: 'shared' });
});
