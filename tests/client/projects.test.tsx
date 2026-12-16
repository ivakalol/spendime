// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { keys } from '../../src/client/api/queries';
import ProjectsPage from '../../src/client/pages/ProjectsPage';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('links an existing expense and refreshes the net budget and the linked transactions', async () => {
  const project = { id: 'trip', name: 'Sofia trip', currency: 'EUR', budget: '500', isArchived: false };
  const expense = { id: 'hotel', kind: 'expense', description: 'Hotel', currency: 'EUR', amount: '600', occurredAt: '2026-11-19T12:00:00Z' };
  let linked = false;
  const mock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (resource, options) => {
    const url = new URL(String(resource), 'http://localhost');
    if (url.pathname === '/api/projects/transactions/hotel' && options?.method === 'PUT') {
      expect(JSON.parse(String(options.body))).toEqual({ projectId: 'trip' });
      linked = true;
      return new Response(null, { status: 204 });
    }
    if (url.pathname === '/api/transactions') {
      expect(Object.fromEntries(url.searchParams)).toMatchObject({ kind: 'expense', currency: 'EUR', projectLinkable: 'true' });
      return Response.json({ data: [expense], meta: { total: 1 } });
    }
    if (url.pathname === '/api/projects') return Response.json({ data: [{ ...project,
      spent: linked ? '350' : '0', remaining: linked ? '150' : '500',
      refundTotal: linked ? '100' : '0', reimbursementTotal: linked ? '150' : '0', entryCount: linked ? 1 : 0,
    }] });
    if (url.pathname === '/api/projects/trip/entries') return Response.json({
      data: linked ? [{ ...expense, netAmount: '350', refundAmount: '100', reimbursedAmount: '150' }] : [],
    });
    throw new Error(`Unexpected request ${url.pathname}`);
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(keys.me, { timezone: 'UTC', baseCurrency: 'EUR' });
  const user = userEvent.setup();
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/app/projects']}>
    <ProjectsPage />
  </MemoryRouter></QueryClientProvider>);
  await user.click(await screen.findByRole('link', { name: 'Sofia trip' }));
  await user.click(screen.getByRole('button', { name: 'Link existing transaction' }));
  const dialog = screen.getByRole('dialog');
  await user.click(await within(dialog).findByRole('button', { name: 'Link', exact: true }));
  expect(await screen.findByText(/Paid €600.00 · refunded €100.00 · reimbursed €150.00/)).toBeInTheDocument();
  expect(screen.getAllByText('€350.00')).toHaveLength(2);
  expect(screen.getByText('Remaining').closest('div')).toHaveTextContent('€150.00');
  expect(mock.mock.calls.filter(([, options]) => options?.method === 'PUT')).toHaveLength(1);
});
