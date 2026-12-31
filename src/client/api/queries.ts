import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { BulkTransactionAssignment } from '../../shared/transactionAssignment';
import { apiRequest, jsonBody } from './client';
import type { Account, AccountInput, ApiEnvelope, Asset, AssetContribution, AssetInput, AssetValuation, Category, CategoryInput, DashboardData, Liability, LiabilityInput, PagedEnvelope, RecurringInput, RecurringRule, Transaction, TransactionUpdateInput, User } from './types';
import type { EventEntry, EventRecord, EventSpending, Project, ProjectInput, SpendingGroupEntry, TransactionCreateInput } from './types';

export const keys = {
  me: ['auth', 'me'] as const, accounts: ['accounts'] as const, categories: ['categories'] as const,
  transactions: ['transactions'] as const, assets: ['assets'] as const, liabilities: ['liabilities'] as const,
  recurring: ['recurring-rules'] as const, dashboard: ['dashboard'] as const,
  projects: ['projects'] as const, events: ['events'] as const,
};
const getData = async <T,>(path: string) => (await apiRequest<ApiEnvelope<T>>(path)).data;
const mutate = <T,>(path: string, method: string, body?: unknown) => apiRequest<ApiEnvelope<T>>(path, { method, ...(body === undefined ? {} : jsonBody(body)) }).then((x) => x?.data);

export function useMe() {
  return useQuery({ queryKey: keys.me, queryFn: async () => {
    try { return (await apiRequest<ApiEnvelope<{ user: User }>>('/api/auth/me', {}, { allowUnauthorized: true })).data.user; }
    catch (error) { if ((error as { status?: number }).status === 401) return null; throw error; }
  }, staleTime: 60_000, retry: false });
}
export const useAccounts = (includeArchived = true) => useQuery({ queryKey: [...keys.accounts, includeArchived], queryFn: () => getData<Account[]>(`/api/accounts?includeArchived=${includeArchived}`) });
export const useCategories = (includeArchived = true) => useQuery({ queryKey: [...keys.categories, includeArchived], queryFn: () => getData<Category[]>(`/api/categories?includeArchived=${includeArchived}`) });
export const useAssets = (includeArchived = true) => useQuery({ queryKey: [...keys.assets, includeArchived], queryFn: () => getData<Asset[]>(`/api/assets?includeArchived=${includeArchived}`) });
export const useLiabilities = (includeClosed = true) => useQuery({ queryKey: [...keys.liabilities, includeClosed], queryFn: () => getData<Liability[]>(`/api/liabilities?includeClosed=${includeClosed}`) });
export const useRecurring = (includeInactive = true) => useQuery({ queryKey: [...keys.recurring, includeInactive], queryFn: () => getData<RecurringRule[]>(`/api/recurring-rules?includeInactive=${includeInactive}`) });
export const useDashboard = (timeframe: string, anchor?: string, from?: string, to?: string, enabled = true) => useQuery({ queryKey: [...keys.dashboard, timeframe, anchor, from, to], queryFn: () => getData<DashboardData>(`/api/dashboard?${new URLSearchParams({ timeframe, ...(anchor ? { anchor } : {}), ...(from && to ? { from, to } : {}) })}`), staleTime: 30_000, enabled });
export const useTransactions = (params: URLSearchParams, enabled = true) => useQuery({ queryKey: [...keys.transactions, params.toString()], queryFn: () => apiRequest<PagedEnvelope<Transaction>>(`/api/transactions?${params}`), placeholderData: (old) => old, enabled });
export const useProjects = (enabled = true) => useQuery({ queryKey: keys.projects, queryFn: () => getData<Project[]>('/api/projects'), enabled });
export const useProjectEntries = (id: string, limit: number, offset: number) => useQuery({
  queryKey: [...keys.projects, id, 'entries', limit, offset],
  queryFn: () => getData<SpendingGroupEntry[]>(`/api/projects/${id}/entries?limit=${limit}&offset=${offset}`),
});
export const useEvents = (enabled = true) => useQuery({ queryKey: keys.events, queryFn: () => getData<EventRecord[]>('/api/events'), enabled });
export const useEventSpending = (id: string) => useQuery({
  queryKey: [...keys.events, id],
  queryFn: () => getData<EventSpending>(`/api/events/${id}`),
});
export const useEventEntries = (id: string, limit: number, offset: number) => useQuery({
  queryKey: [...keys.events, id, 'entries', limit, offset],
  queryFn: () => getData<EventEntry[]>(`/api/events/${id}/entries?limit=${limit}&offset=${offset}`),
});
async function assetHistory<T>(path:string) {
  const first=await apiRequest<PagedEnvelope<T>>(path);
  while(first.data.length<first.meta.total) {
    const next=await apiRequest<PagedEnvelope<T>>(path+'&offset='+first.data.length);
    if(!next.data.length) break;
    first.data.push(...next.data);
  }
  return first;
}
export const useAssetContributions = (id: string) => useQuery({ queryKey: [...keys.assets, id, 'contributions'], queryFn: () => assetHistory<AssetContribution>(`/api/assets/${id}/contributions?limit=100`) });
export const useAssetValuations = (id: string) => useQuery({ queryKey: [...keys.assets, id, 'valuations'], queryFn: () => assetHistory<AssetValuation>(`/api/assets/${id}/valuations?limit=100`) });

function useDomainMutation<TInput, TResult>(path: string | ((input: TInput) => string), method: string, invalidates: readonly (readonly unknown[])[]) {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn: (input: TInput) => mutate<TResult>(typeof path === 'function' ? path(input) : path, method, method === 'DELETE' ? undefined : input), onSuccess: async () => { await Promise.all(invalidates.map((key) => queryClient.invalidateQueries({ queryKey: key }))); } });
}
export const useCreateAccount = () => useDomainMutation<AccountInput, Account>('/api/accounts', 'POST', [keys.accounts, keys.dashboard]);
export const useUpdateAccount = (id: string) => useDomainMutation<AccountInput, Account>(`/api/accounts/${id}`, 'PATCH', [keys.accounts, keys.dashboard, keys.transactions, keys.categories]);
export const useArchiveAccount = () => useDomainMutation<string, void>((id) => `/api/accounts/${id}`, 'DELETE', [keys.accounts, keys.dashboard]);
export const useRestoreAccount = (id: string) => useDomainMutation<void, Account>(`/api/accounts/${id}/restore`, 'POST', [keys.accounts, keys.dashboard]);
export const usePermanentlyDeleteAccount = () => useDomainMutation<string, void>((id) => `/api/accounts/${id}/permanent`, 'DELETE', [keys.accounts, keys.dashboard]);
export const useCreateCategory = () => useDomainMutation<CategoryInput, Category>('/api/categories', 'POST', [keys.categories]);
export const useReorderCategories = () => useDomainMutation<{ ids: string[] }, Category[]>('/api/categories/order', 'PATCH', [keys.categories]);
export const useUpdateCategory = (id: string) => useDomainMutation<CategoryInput, Category>(`/api/categories/${id}`, 'PATCH', [keys.categories, keys.transactions, keys.dashboard, keys.events]);
export const useArchiveCategory = () => useDomainMutation<string, void>((id) => `/api/categories/${id}`, 'DELETE', [keys.categories, keys.transactions]);
export const useRestoreCategory = (id: string) => useDomainMutation<void, Category>(`/api/categories/${id}/restore`, 'POST', [keys.categories]);
export const usePermanentlyDeleteCategory = () => useDomainMutation<string, void>((id) => `/api/categories/${id}/permanent`, 'DELETE', [keys.categories, keys.transactions, keys.recurring, keys.dashboard, keys.events, ['banking']]);
export const useCreateTransaction = () => useDomainMutation<TransactionCreateInput, Transaction>('/api/transactions', 'POST', [keys.transactions, keys.accounts, keys.dashboard, keys.assets, keys.liabilities, keys.projects, keys.events, keys.recurring]);
export const useUpdateTransaction = (id: string) => useDomainMutation<TransactionUpdateInput, Transaction>(`/api/transactions/${id}`, 'PATCH', [keys.transactions, keys.accounts, keys.dashboard, keys.assets, keys.liabilities, keys.recurring, keys.projects, keys.events, ['banking']]);
export const useLinkRefund = (id:string) => useDomainMutation<{expenseId:string|null},Transaction>(
  `/api/transactions/${id}/refund`,'PATCH',[keys.transactions,keys.accounts,keys.dashboard,keys.projects,keys.events,['banking']]);
export const useApplyRepayment = (id: string) => useDomainMutation<{expenseId:string; amount:string;remainderIsIncome?:boolean}, Transaction>(
  `/api/transactions/${id}/repayment`, 'PATCH',
  [keys.transactions, keys.accounts, keys.dashboard, keys.recurring, keys.projects, keys.events, ['banking']],
);
export const useCorrectBankDirection = (id: string) => useDomainMutation<{direction:'credit'|'debit'}, Transaction>(
  `/api/transactions/${id}/bank-direction`, 'PATCH',
  [keys.transactions, keys.accounts, keys.dashboard, keys.projects, keys.events, ['banking']],
);
export const useVoidTransaction = () => useDomainMutation<string, void>((id) => `/api/transactions/${id}`, 'DELETE', [keys.transactions, keys.accounts, keys.dashboard, keys.assets, keys.liabilities, keys.projects, keys.events, keys.recurring]);
export const useBulkAssignTransactions = () => useDomainMutation<BulkTransactionAssignment, void>(
  '/api/transactions/bulk-assign', 'POST', [keys.transactions, keys.dashboard, keys.events, ['banking']],
);
export const useCreateProject = () => useDomainMutation<ProjectInput, Project>('/api/projects', 'POST', [keys.projects]);
export const useUpdateProject = (id: string) => useDomainMutation<Partial<Omit<ProjectInput, 'currency'> & { isArchived: boolean }>, Project>(
  `/api/projects/${id}`, 'PATCH', [keys.projects, keys.transactions],
);
export const useCreateEvent = () => useDomainMutation<{ name: string }, EventRecord>('/api/events', 'POST', [keys.events]);
export const useRenameEvent = (id: string) => useDomainMutation<{ name: string }, EventRecord>(
  `/api/events/${id}`, 'PATCH', [keys.events, keys.transactions],
);
export function useSetTransactionGroup(group: 'project' | 'event') {
  const queryClient = useQueryClient();
  const collection = group === 'project' ? 'projects' : 'events';
  return useMutation({
    mutationFn: ({ transactionId, groupId }: { transactionId: string; groupId: string | null }) =>
      apiRequest<void>(`/api/${collection}/transactions/${transactionId}`, { method: 'PUT', ...jsonBody({ [`${group}Id`]: groupId }) }),
    onSuccess: async () => {
      await Promise.all([keys[collection], keys.transactions].map(queryKey => queryClient.invalidateQueries({ queryKey })));
    },
  });
}
export const useCreateAsset = () => useDomainMutation<AssetInput, Asset>('/api/assets', 'POST', [keys.assets, keys.dashboard]);
export const useArchiveAsset = () => useDomainMutation<string, void>((id) => `/api/assets/${id}`, 'DELETE', [keys.assets, keys.dashboard]);
export const useAddContribution = (id: string) => useDomainMutation<Record<string, unknown>, unknown>(`/api/assets/${id}/contributions`, 'POST', [keys.assets, keys.transactions, keys.accounts, keys.dashboard]);
export const useAddValuation = (id: string) => useDomainMutation<Record<string, unknown>, AssetValuation>(`/api/assets/${id}/valuations`, 'POST', [keys.assets, keys.dashboard]);
export const useUpdateAssetValuation = (assetId: string, valuationId: string) => useDomainMutation<{ value: string; note: string | null }, AssetValuation>(`/api/assets/${assetId}/valuations/${valuationId}`, 'PATCH', [keys.assets, keys.dashboard]);
export const useCreateLiability = () => useDomainMutation<LiabilityInput, Liability>('/api/liabilities', 'POST', [keys.liabilities, keys.dashboard]);
export const useUpdateLiability = (id: string) => useDomainMutation<LiabilityInput, Liability>(`/api/liabilities/${id}`, 'PATCH', [keys.liabilities, keys.dashboard]);
export const useCancelLiability = () => useDomainMutation<string, void>((id) => `/api/liabilities/${id}`, 'DELETE', [keys.liabilities, keys.dashboard]);
export const useCreateRecurring = () => useDomainMutation<RecurringInput, RecurringRule>('/api/recurring-rules', 'POST', [keys.recurring, keys.dashboard]);
export const useUpdateRecurring = (id: string) => useDomainMutation<RecurringInput, RecurringRule>(`/api/recurring-rules/${id}`, 'PATCH', [keys.recurring, keys.dashboard]);
export const useDisableRecurring = () => useDomainMutation<string, void>((id) => `/api/recurring-rules/${id}`, 'DELETE', [keys.recurring, keys.dashboard]);
export const usePaymentCandidates = (id: string, search: string, enabled: boolean) => useQuery({
  queryKey: [...keys.transactions, 'recurring-payment-candidates', id, search],
  queryFn: () => getData<Array<{id:string;name:string;occurredAt:string;accountName:string}>>(
    `/api/recurring-rules/${id}/payment-candidates?${new URLSearchParams({search})}`,
  ),
  enabled,
});
export const usePayOccurrence = (id: string, dueOn: string) => useDomainMutation<
  {transactionId:string} | {sourceAccountId:string;occurredAt:string}, {id:string}
>(`/api/recurring-rules/${id}/occurrences/${dueOn}/payment`, 'POST', [keys.transactions, keys.accounts, keys.dashboard,keys.recurring]);

export const useSavePreferences = () => useDomainMutation<{baseCurrency?: string; timezone?: string; completeOnboarding?: true; customMonthEnabled?: boolean; monthStartDay?: number}, {saved: boolean}>('/api/auth/preferences', 'PATCH', [keys.me, keys.dashboard]);
