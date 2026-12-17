// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { keys } from '../../src/client/api/queries';
import EventsPage from '../../src/client/pages/EventsPage';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('creates an event with just a name, then shows the net category breakdown after an expense is linked', async () => {
  const event = { id: 'trip', name: 'Serbia trip' };
  const dinner = { id: 'dinner', description: 'Dinner', kind: 'expense', amount: '45', currency: 'EUR', occurredAt: '2026-11-19T12:00:00Z' };
  const category = { categoryId: 'food', categoryName: 'Food', isSystem: true };
  let created = false;
  let linked = false;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (resource, options) => {
    const url = new URL(String(resource), 'http://localhost');
    if (url.pathname === '/api/events' && options?.method === 'POST') {
      expect(JSON.parse(String(options.body))).toEqual({ name: 'Serbia trip' });
      created = true;
      return Response.json({ data: event }, { status: 201 });
    }
    if (url.pathname === '/api/events/transactions/dinner' && options?.method === 'PUT') {
      expect(JSON.parse(String(options.body))).toEqual({ eventId: 'trip' });
      linked = true;
      return new Response(null, { status: 204 });
    }
    if (url.pathname === '/api/events') return Response.json({ data: created ? [event] : [] });
    if (url.pathname === '/api/transactions') {
      expect(Object.fromEntries(url.searchParams)).toMatchObject({ kind: 'expense', spendingLinkable: 'true' });
      return Response.json({ data: [dinner], meta: { total: 1 } });
    }
    if (url.pathname === '/api/events/trip') return Response.json({ data: {
      ...event,
      totals: linked ? [{ currency: 'EUR', spent: '25', refundTotal: '5', reimbursementTotal: '15', entryCount: 1 }] : [],
      categories: linked ? [{ ...category, currency: 'EUR', spent: '25' }] : [],
    } });
    if (url.pathname === '/api/events/trip/entries') return Response.json({
      data: linked ? [{ ...dinner, ...category, netAmount: '25' }] : [],
    });
    throw new Error(`Unexpected request ${url.pathname}`);
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(keys.me, { timezone: 'UTC', baseCurrency: 'EUR' });
  const user = userEvent.setup();
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/app/events']}>
    <EventsPage />
  </MemoryRouter></QueryClientProvider>);

  await user.click(screen.getByRole('button', { name: 'New event' }));
  const editor = screen.getByRole('dialog');
  await user.type(within(editor).getByLabelText('Event name'), 'Serbia trip');
  expect(within(editor).queryByLabelText('Budget')).not.toBeInTheDocument();
  await user.click(within(editor).getByRole('button', { name: 'Create event' }));
  expect(await screen.findByRole('heading', { name: 'Serbia trip' })).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Link existing transaction' }));
  await user.click(await within(screen.getByRole('dialog')).findByRole('button', { name: 'Link', exact: true }));
  await screen.findByRole('heading', { name: 'Spending by category' });
  expect(screen.getByText('Food', { selector: 'dt' }).closest('div')).toHaveTextContent('€25.00');
  expect(screen.getByRole('heading', { name: /Net spent/ }).parentElement).toHaveTextContent('€25.00');
  expect(screen.getByText('Dinner')).toBeInTheDocument();
});
