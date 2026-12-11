import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import type {
  Debt,
  DebtCreateInput,
  DebtSettlement,
  DebtSettlementInput,
  DebtUpdateInput,
  DuesQuery,
  DuesSummary,
  ImportInput,
  PaginatedResult,
  Space,
  SpaceInput,
  SpaceUpdateInput,
  Transaction,
  TransactionInput,
  TransactionQuery,
  TransactionUpdateInput,
} from "@ledg/shared";

import { getApi, type AnalyticsPeriod } from "./api";

export const queryKeys = {
  spaces: ["spaces"] as const,
  space: (id: string) => ["spaces", id] as const,
  spaceMembers: (spaceId: string) => ["spaces", spaceId, "members"] as const,
  spaceInvitations: (spaceId: string) => ["spaces", spaceId, "invitations"] as const,
  pendingInvitations: ["invitations", "pending"] as const,
  invitationPreview: (token: string) => ["invitations", "preview", token] as const,
  notifications: (page = 1, pageSize = 20) => ["notifications", page, pageSize] as const,
  notificationPreferences: ["me", "notification-preferences"] as const,
  profile: ["me", "profile"] as const,
  transactions: (spaceId: string, query: TransactionListQuery = {}) =>
    ["spaces", spaceId, "transactions", query] as const,
  allTransactions: (page = 1, pageSize = 20) =>
    ["transactions", "all", page, pageSize] as const,
  analyticsSummary: (
    spaceId: string,
    period: AnalyticsPeriod,
    dateFrom?: string,
    dateTo?: string
  ) => ["spaces", spaceId, "analytics", "summary", period, dateFrom, dateTo] as const,
  analyticsRecurring: (spaceId: string) =>
    ["spaces", spaceId, "analytics", "recurring"] as const,
  dashboardSummary: () => ["dashboard", "summary"] as const,
  duesSummary: () => ["dues", "summary"] as const,
  dues: (query: Partial<DuesQuery> = {}) => ["dues", "list", query] as const,
  due: (id: string) => ["dues", id] as const,
};

type TransactionListQuery = Omit<TransactionQuery, "page" | "pageSize"> & {
  page?: number;
  pageSize?: number;
};

const transactionListKey = (spaceId: string) =>
  ["spaces", spaceId, "transactions"] as const;

type TransactionList = PaginatedResult<Transaction>;

function tempId() {
  return `temp-${crypto.randomUUID()}`;
}

function updateTransactionLists(
  client: QueryClient,
  spaceId: string,
  update: (
    items: Transaction[],
    total: number
  ) => {
    items: Transaction[];
    total: number;
  }
) {
  client.setQueriesData<TransactionList>(
    { queryKey: transactionListKey(spaceId) },
    (old) => {
      if (!old) return old;
      const { items, total } = update(old.items, old.total);
      return { ...old, items, total };
    }
  );
}

function snapshotTransactionLists(client: QueryClient, spaceId: string) {
  return client.getQueriesData<TransactionList>({
    queryKey: transactionListKey(spaceId),
  });
}

function replaceInTransactionLists(
  client: QueryClient,
  spaceId: string,
  id: string,
  replacement: Transaction
) {
  client.setQueriesData<TransactionList>(
    { queryKey: transactionListKey(spaceId) },
    (old) => {
      if (!old) return old;
      return {
        ...old,
        items: old.items.map((t) => (t.id === id ? replacement : t)),
      };
    }
  );
}

function restoreTransactionLists(
  client: QueryClient,
  previous: ReturnType<typeof snapshotTransactionLists>
) {
  for (const [key, data] of previous) {
    if (data !== undefined) {
      client.setQueryData<TransactionList>(key, data);
    } else {
      client.removeQueries({ queryKey: key, exact: true });
    }
  }
}

// ─── Spaces ───────────────────────────────────────────────────────────────────

export function useSpaces(options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: queryKeys.spaces,
    queryFn: () => getApi().spaces.list(),
    staleTime: 60_000,
    enabled: options?.enabled ?? true,
  });
}

/** Spaces keyed by id, for resolving a transaction's space from a list row. */
export function useSpaceLookup(): Map<string, Space> {
  const { data } = useSpaces();

  return useMemo(() => new Map((data ?? []).map((space) => [space.id, space])), [data]);
}

export function useCreateSpace() {
  const queryClient = useQueryClient();
  // Idempotency key is generated once per logical submit and reused across
  // retries until the request settles, so rapid double-submits can't create
  // duplicate spaces.
  let pendingKey: string | null = null;
  return useMutation({
    mutationFn: async (data: SpaceInput) => {
      const idempotencyKey = pendingKey ?? (pendingKey = crypto.randomUUID());
      return getApi().spaces.create(data, idempotencyKey);
    },
    onMutate: async (data) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.spaces });
      const previous = queryClient.getQueryData<Space[]>(queryKeys.spaces);

      const now = new Date().toISOString();
      const optimistic: Space = {
        id: tempId(),
        ownerId: "",
        name: data.name,
        type: data.type,
        isShared: false,
        members: [],
        createdAt: now,
        updatedAt: now,
      };

      queryClient.setQueryData<Space[]>(queryKeys.spaces, (old) => [
        ...(old ?? []),
        optimistic,
      ]);

      return { previous, tempId: optimistic.id };
    },
    onSuccess: (result, _variables, context) => {
      pendingKey = null;
      const real = result.space;
      queryClient.setQueryData<Space[]>(queryKeys.spaces, (old) =>
        (old ?? []).map((s) => (s.id === context.tempId ? real : s))
      );
      queryClient.invalidateQueries({ queryKey: queryKeys.spaces });
    },
    onError: (_error, _variables, context) => {
      pendingKey = null;
      if (context?.previous !== undefined) {
        queryClient.setQueryData(queryKeys.spaces, context?.previous);
      }
    },
  });
}

export function useUpdateSpace() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: SpaceUpdateInput }) =>
      getApi().spaces.update(id, data),
    onMutate: async ({ id, data }) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.spaces });
      const previous = queryClient.getQueryData<Space[]>(queryKeys.spaces);

      queryClient.setQueryData<Space[]>(queryKeys.spaces, (old) =>
        (old ?? []).map((s) =>
          s.id === id ? { ...s, ...data, updatedAt: new Date().toISOString() } : s
        )
      );

      return { previous };
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.spaces });
    },
    onError: (_error, _variables, context) => {
      if (context?.previous !== undefined) {
        queryClient.setQueryData(queryKeys.spaces, context?.previous);
      }
    },
  });
}

export function useDeleteSpace() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, confirmName }: { id: string; confirmName: string }) =>
      getApi().spaces.remove(id, confirmName),
    onMutate: async ({ id }) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.spaces });
      await queryClient.cancelQueries({ queryKey: transactionListKey(id) });

      const previousSpaces = queryClient.getQueryData<Space[]>(queryKeys.spaces);
      const previousTransactions = snapshotTransactionLists(queryClient, id);

      queryClient.setQueryData<Space[]>(queryKeys.spaces, (old) =>
        (old ?? []).filter((s) => s.id !== id)
      );
      queryClient.removeQueries({ queryKey: transactionListKey(id) });

      return { previousSpaces, previousTransactions };
    },
    onSuccess: (_data, { id }) => {
      queryClient.removeQueries({ queryKey: transactionListKey(id) });
      queryClient.removeQueries({ queryKey: queryKeys.space(id) });
      queryClient.invalidateQueries({ queryKey: queryKeys.spaces });
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
      queryClient.invalidateQueries({ queryKey: queryKeys.dashboardSummary() });
      queryClient.invalidateQueries({ queryKey: ["dues"] });
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
    },
    onError: (_error, _variables, context) => {
      if (context?.previousSpaces !== undefined) {
        queryClient.setQueryData(queryKeys.spaces, context?.previousSpaces);
      }
      restoreTransactionLists(queryClient, context?.previousTransactions);
    },
  });
}

// ─── Transactions ─────────────────────────────────────────────────────────────

export function useTransactions(spaceId: string, query: TransactionListQuery = {}) {
  return useQuery({
    queryKey: queryKeys.transactions(spaceId, query),
    queryFn: () => getApi().transactions.list(spaceId, query),
    enabled: !!spaceId,
    staleTime: 60_000,
  });
}

function invalidateTransactionQueries(
  queryClient: ReturnType<typeof useQueryClient>,
  spaceId: string
) {
  queryClient.invalidateQueries({
    queryKey: ["spaces", spaceId, "transactions"],
  });
  queryClient.invalidateQueries({
    queryKey: ["transactions"],
  });
}

export function useCreateTransaction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ spaceId, data }: { spaceId: string; data: TransactionInput }) =>
      getApi().transactions.create(spaceId, data),
    onMutate: async ({ spaceId, data }) => {
      await queryClient.cancelQueries({
        queryKey: transactionListKey(spaceId),
      });
      await queryClient.cancelQueries({
        queryKey: ["transactions", "all"],
      });
      const previous = snapshotTransactionLists(queryClient, spaceId);

      const optimisticId = tempId();
      const now = new Date().toISOString();
      const optimistic: Transaction = {
        id: optimisticId,
        spaceId,
        category: data.category,
        type: data.type,
        amount: data.amount,
        note: data.note ?? "",
        date: typeof data.date === "string" ? data.date : data.date.toISOString(),
        paymentMethod: data.paymentMethod ?? null,
        source: data.source ?? "manual",
        createdAt: now,
        updatedAt: now,
      };

      updateTransactionLists(queryClient, spaceId, (items, total) => ({
        items: [optimistic, ...items],
        total: total + 1,
      }));

      queryClient.setQueriesData<{ items: Transaction[]; total: number }>(
        { queryKey: ["transactions", "all"] },
        (old) => {
          if (!old) return old;
          return {
            ...old,
            items: [optimistic, ...old.items],
            total: old.total + 1,
          };
        }
      );

      return { previous, tempId: optimisticId };
    },
    onSuccess: (real, variables, context) => {
      replaceInTransactionLists(queryClient, variables.spaceId, context.tempId, real);
      queryClient.setQueriesData<{ items: Transaction[]; total: number }>(
        { queryKey: ["transactions", "all"] },
        (old) => {
          if (!old) return old;
          return {
            ...old,
            items: old.items.map((t) => (t.id === context.tempId ? real : t)),
          };
        }
      );
      invalidateTransactionQueries(queryClient, variables.spaceId);
      queryClient.invalidateQueries({
        queryKey: ["spaces", variables.spaceId, "analytics"],
      });
      queryClient.invalidateQueries({ queryKey: queryKeys.dashboardSummary() });
    },
    onError: (_error, _variables, context) => {
      restoreTransactionLists(queryClient, context?.previous);
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
    },
  });
}

export function useUpdateTransaction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      spaceId,
      newSpaceId,
      id,
      data,
    }: {
      spaceId: string;
      newSpaceId: string;
      id: string;
      data: TransactionUpdateInput;
    }) =>
      getApi().transactions.update(
        newSpaceId,
        id,
        spaceId !== newSpaceId ? { ...data, fromSpaceId: spaceId } : data
      ),
    onMutate: async ({ spaceId, newSpaceId, id, data }) => {
      const moved = spaceId !== newSpaceId;

      await queryClient.cancelQueries({
        queryKey: transactionListKey(spaceId),
      });
      await queryClient.cancelQueries({
        queryKey: ["transactions", "all"],
      });
      const previous = snapshotTransactionLists(queryClient, spaceId);

      if (moved) {
        await queryClient.cancelQueries({
          queryKey: transactionListKey(newSpaceId),
        });
      }
      const previousNew = moved
        ? snapshotTransactionLists(queryClient, newSpaceId)
        : undefined;

      const dateStr =
        typeof data.date === "string"
          ? data.date
          : data.date
            ? data.date.toISOString()
            : undefined;

      // Find existing transaction to preserve fields
      const allTx = queryClient.getQueryData<{ items: Transaction[]; total: number }>([
        "transactions",
        "all",
      ]);
      const existingTx =
        previous.flatMap(([_, d]) => d?.items ?? []).find((t) => t.id === id) ??
        allTx?.items.find((t) => t.id === id);

      if (moved) {
        updateTransactionLists(queryClient, spaceId, (items, total) => ({
          items: items.filter((t) => t.id !== id),
          total: Math.max(0, total - 1),
        }));

        updateTransactionLists(queryClient, newSpaceId, (items, total) => ({
          items: [
            {
              ...(existingTx ?? {}),
              ...data,
              id,
              spaceId: newSpaceId,
              date: dateStr ?? existingTx?.date ?? new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            } as Transaction,
            ...items.filter((t) => t.id !== id),
          ],
          total: total + 1,
        }));
      } else {
        updateTransactionLists(queryClient, spaceId, (items, total) => ({
          items: items.map((t) =>
            t.id === id
              ? {
                  ...t,
                  ...data,
                  date: dateStr ?? t.date,
                  updatedAt: new Date().toISOString(),
                }
              : t
          ),
          total,
        }));
      }

      // Optimistically update allTransactions
      queryClient.setQueriesData<{ items: Transaction[]; total: number }>(
        { queryKey: ["transactions", "all"] },
        (old) => {
          if (!old) return old;
          return {
            ...old,
            items: old.items.map((t) =>
              t.id === id
                ? {
                    ...t,
                    ...data,
                    spaceId: newSpaceId,
                    date: dateStr ?? t.date,
                    updatedAt: new Date().toISOString(),
                  }
                : t
            ),
          };
        }
      );

      return { previous, previousNew, moved };
    },
    onSuccess: (_data, variables) => {
      invalidateTransactionQueries(queryClient, variables.spaceId);
      queryClient.invalidateQueries({
        queryKey: ["spaces", variables.spaceId, "analytics"],
      });
      if (variables.newSpaceId !== variables.spaceId) {
        invalidateTransactionQueries(queryClient, variables.newSpaceId);
        queryClient.invalidateQueries({
          queryKey: ["spaces", variables.newSpaceId, "analytics"],
        });
      }
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
      queryClient.invalidateQueries({ queryKey: queryKeys.dashboardSummary() });
    },
    onError: (_error, _variables, context) => {
      restoreTransactionLists(queryClient, context?.previous);
      if (context?.moved && context?.previousNew) {
        restoreTransactionLists(queryClient, context?.previousNew);
      }
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
    },
  });
}

export function useDeleteTransaction(spaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => getApi().transactions.remove(spaceId, id),
    onMutate: async (id) => {
      await queryClient.cancelQueries({
        queryKey: transactionListKey(spaceId),
      });
      await queryClient.cancelQueries({
        queryKey: ["transactions", "all"],
      });
      const previous = snapshotTransactionLists(queryClient, spaceId);

      updateTransactionLists(queryClient, spaceId, (items, total) => ({
        items: items.filter((t) => t.id !== id),
        total: Math.max(0, total - 1),
      }));

      queryClient.setQueriesData<{ items: Transaction[]; total: number }>(
        { queryKey: ["transactions", "all"] },
        (old) => {
          if (!old) return old;
          return {
            ...old,
            items: old.items.filter((t) => t.id !== id),
            total: Math.max(0, old.total - 1),
          };
        }
      );

      return { previous };
    },
    onSuccess: () => {
      invalidateTransactionQueries(queryClient, spaceId);
      queryClient.invalidateQueries({
        queryKey: ["spaces", spaceId, "analytics"],
      });
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
      queryClient.invalidateQueries({ queryKey: queryKeys.dashboardSummary() });
    },
    onError: (_error, _id, context) => {
      restoreTransactionLists(queryClient, context.previous);
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
    },
  });
}

// ─── Aggregated Data (for hooks that need all raw transactions client-side) ───

export interface AggregatedData {
  spaces: Space[];
  transactions: Transaction[];
  loading: boolean;
  fetching: boolean;
  error: unknown;
  refetch: () => void;
}

export function useAllData(): AggregatedData {
  const spacesQuery = useSpaces();

  const transactionsQuery = useQuery({
    queryKey: ["transactions", "all"] as const,
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      // Aggregate every page so consumers never work from a partial list
      const pageSize = 100;
      const first = await getApi().transactions.listAll(1, pageSize);
      if (first.items.length >= first.total) return first;

      const items = [...first.items];
      const totalPages = Math.ceil(first.total / pageSize);
      for (let page = 2; page <= totalPages; page++) {
        if (signal.aborted) {
          throw new DOMException("Aborted", "AbortError");
        }
        const next = await getApi().transactions.listAll(page, pageSize);
        items.push(...next.items);
      }
      return { ...first, items };
    },
    staleTime: 60_000,
    enabled: !!spacesQuery.data,
  });

  const refetchSpaces = spacesQuery.refetch;
  const refetchTransactions = transactionsQuery.refetch;
  const refetch = useCallback(() => {
    void refetchSpaces();
    void refetchTransactions();
  }, [refetchSpaces, refetchTransactions]);

  return {
    spaces: spacesQuery.data ?? [],
    transactions: transactionsQuery.data?.items ?? [],
    loading: spacesQuery.isLoading || transactionsQuery.isLoading,
    fetching: spacesQuery.isFetching || transactionsQuery.isFetching,
    error: spacesQuery.error ?? transactionsQuery.error,
    refetch,
  };
}

export function usePaginatedAllTransactions(page = 1, pageSize = 20) {
  return useQuery({
    queryKey: queryKeys.allTransactions(page, pageSize),
    queryFn: () => getApi().transactions.listAll(page, pageSize),
    staleTime: 60_000,
  });
}

export interface AllTransactionsQueryFilter {
  type?: string;
  spaceId?: string;
  keyword?: string;
}

export function useFilteredAllTransactions(
  page: number,
  pageSize: number,
  filters: AllTransactionsQueryFilter
) {
  return useQuery({
    queryKey: ["transactions", "all", page, pageSize, filters] as const,
    queryFn: () => getApi().transactions.listAll(page, pageSize, filters),
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });
}

const EXPORT_MAX_PAGES = 50;

/** Fetches every page matching the filters (capped) — used by CSV export. */
export async function fetchAllFilteredTransactions(
  filters: AllTransactionsQueryFilter
): Promise<Transaction[]> {
  const pageSize = 100;
  const first = await getApi().transactions.listAll(1, pageSize, filters);
  if (first.items.length >= first.total) return first.items;

  const items = [...first.items];
  const totalPages = Math.min(Math.ceil(first.total / pageSize), EXPORT_MAX_PAGES);
  for (let page = 2; page <= totalPages; page++) {
    const next = await getApi().transactions.listAll(page, pageSize, filters);
    items.push(...next.items);
  }
  return items;
}

// ─── Server-computed Analytics Hooks ─────────────────────────────────────────

export function useAnalyticsSummary(
  spaceId: string,
  period: AnalyticsPeriod = "month",
  dateFrom?: string,
  dateTo?: string
) {
  return useQuery({
    queryKey: queryKeys.analyticsSummary(spaceId, period, dateFrom, dateTo),
    queryFn: () => getApi().analytics.summary(spaceId, period, dateFrom, dateTo),
    enabled: !!spaceId,
    staleTime: 60_000,
  });
}

export function useAnalyticsRecurring(spaceId: string) {
  return useQuery({
    queryKey: queryKeys.analyticsRecurring(spaceId),
    queryFn: () => getApi().analytics.recurring(spaceId),
    enabled: !!spaceId,
    staleTime: 60_000,
  });
}

// ─── Dashboard Hook ──────────────────────────────────────────────────────────

export function useDashboardSummary() {
  return useQuery({
    queryKey: queryKeys.dashboardSummary(),
    queryFn: () => getApi().dashboard.summary(),
    staleTime: 5 * 60_000, // 5 minutes
    refetchOnWindowFocus: true,
  });
}

// ─── Dues Hooks ─────────────────────────────────────────────────────────────

export function useDuesSummary() {
  return useQuery({
    queryKey: queryKeys.duesSummary(),
    queryFn: () => getApi().dues.summary(),
    staleTime: 30_000,
    refetchOnWindowFocus: true,
  });
}

export function useDues(query: Partial<DuesQuery> = {}) {
  return useQuery({
    queryKey: queryKeys.dues(query),
    queryFn: () => getApi().dues.list(query),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
}

export function useDue(id: string) {
  return useQuery({
    queryKey: queryKeys.due(id),
    queryFn: () => getApi().dues.get(id),
    enabled: !!id,
    staleTime: 30_000,
  });
}

export function useCreateDue() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (data: DebtCreateInput) => getApi().dues.create(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["dues"] });
      queryClient.invalidateQueries({ queryKey: ["spaces"] });
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    },
  });
}

export function useSettleDue() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: DebtSettlementInput }) =>
      getApi().dues.settle(id, data),
    onSuccess: (_result, variables) => {
      queryClient.invalidateQueries({ queryKey: ["dues"] });
      queryClient.invalidateQueries({ queryKey: queryKeys.due(variables.id) });
      queryClient.invalidateQueries({ queryKey: ["spaces"] });
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    },
  });
}

export function useUpdateDue() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: DebtUpdateInput }) =>
      getApi().dues.update(id, data),
    onSuccess: (_result, variables) => {
      queryClient.invalidateQueries({ queryKey: ["dues"] });
      queryClient.invalidateQueries({ queryKey: queryKeys.due(variables.id) });
      queryClient.invalidateQueries({ queryKey: ["spaces"] });
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    },
  });
}

export function useUndoSettlement() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, settlementId }: { id: string; settlementId: string }) =>
      getApi().dues.undoSettlement(id, settlementId),
    onSuccess: (_result, variables) => {
      queryClient.invalidateQueries({ queryKey: ["dues"] });
      queryClient.invalidateQueries({ queryKey: queryKeys.due(variables.id) });
      queryClient.invalidateQueries({ queryKey: ["spaces"] });
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    },
  });
}

export function useDeleteDue() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (id: string) => getApi().dues.remove(id),
    onSuccess: (_result, id) => {
      queryClient.invalidateQueries({ queryKey: ["dues"] });
      queryClient.removeQueries({ queryKey: queryKeys.due(id) });
      queryClient.invalidateQueries({ queryKey: ["spaces"] });
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    },
  });
}

export function useSpace(id: string | undefined) {
  return useQuery({
    queryKey: queryKeys.space(id || ""),
    queryFn: () => getApi().spaces.get(id!),
    enabled: Boolean(id),
  });
}

export function useSpaceMembers(spaceId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.spaceMembers(spaceId || ""),
    queryFn: () => getApi().spaces.getMembers(spaceId!),
    enabled: Boolean(spaceId),
  });
}

export function useSpaceInvitations(spaceId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.spaceInvitations(spaceId || ""),
    queryFn: () => getApi().spaces.getInvitations(spaceId!),
    enabled: Boolean(spaceId),
  });
}

export function useInviteMember() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ spaceId, identifier }: { spaceId: string; identifier: string }) =>
      getApi().spaces.inviteMember(spaceId, identifier),
    onSuccess: (_result, { spaceId }) => {
      queryClient.invalidateQueries({
        queryKey: queryKeys.spaceInvitations(spaceId),
      });
      queryClient.invalidateQueries({ queryKey: ["spaces"] });
    },
  });
}

export function useRemoveMember() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ spaceId, userId }: { spaceId: string; userId: string }) =>
      getApi().spaces.removeMember(spaceId, userId),
    onSuccess: (_result, { spaceId }) => {
      queryClient.invalidateQueries({
        queryKey: queryKeys.spaceMembers(spaceId),
      });
      queryClient.invalidateQueries({ queryKey: queryKeys.space(spaceId) });
      queryClient.invalidateQueries({ queryKey: ["spaces"] });
    },
  });
}

export function useTransferOwnership() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ spaceId, userId }: { spaceId: string; userId: string }) =>
      getApi().spaces.transferOwnership(spaceId, userId),
    onSuccess: (_result, { spaceId }) => {
      queryClient.invalidateQueries({
        queryKey: queryKeys.spaceMembers(spaceId),
      });
      queryClient.invalidateQueries({ queryKey: queryKeys.space(spaceId) });
      queryClient.invalidateQueries({ queryKey: ["spaces"] });
    },
  });
}

export function useLeaveSpace() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (spaceId: string) => getApi().spaces.leave(spaceId),
    onSuccess: (_result, spaceId) => {
      queryClient.invalidateQueries({ queryKey: ["spaces"] });
      queryClient.removeQueries({ queryKey: queryKeys.space(spaceId) });
      queryClient.removeQueries({ queryKey: queryKeys.spaceMembers(spaceId) });
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    },
  });
}

// ─── Invitations Hooks ───────────────────────────────────────────────────────

export function usePendingInvitations() {
  return useQuery({
    queryKey: queryKeys.pendingInvitations,
    queryFn: () => getApi().invitations.getPending(),
  });
}

export function useInvitationPreview(token: string | undefined) {
  return useQuery({
    queryKey: queryKeys.invitationPreview(token || ""),
    queryFn: () => getApi().invitations.getPreview(token!),
    enabled: Boolean(token),
    retry: false,
  });
}

export function useAcceptInvitationByToken() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (token: string) => getApi().invitations.acceptByToken(token),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["spaces"] });
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      queryClient.invalidateQueries({ queryKey: queryKeys.pendingInvitations });
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
    },
  });
}

export function useAcceptInvitation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (id: string) => getApi().invitations.accept(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["spaces"] });
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      queryClient.invalidateQueries({ queryKey: queryKeys.pendingInvitations });
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
    },
  });
}

export function useRejectInvitation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (id: string) => getApi().invitations.reject(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.pendingInvitations });
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
    },
  });
}

export function useRejectInvitationByToken() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (token: string) => getApi().invitations.rejectByToken(token),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.pendingInvitations });
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
      queryClient.invalidateQueries({ queryKey: ["spaces"] });
    },
  });
}

export function useResendInvitation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (id: string) => getApi().invitations.resend(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["spaces"] });
    },
  });
}

export function useCancelInvitation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (id: string) => getApi().invitations.cancel(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["spaces"] });
      queryClient.invalidateQueries({ queryKey: queryKeys.pendingInvitations });
    },
  });
}

// ─── Notifications Hooks ─────────────────────────────────────────────────────

export function useNotifications(page = 1, pageSize = 20) {
  return useQuery({
    queryKey: queryKeys.notifications(page, pageSize),
    queryFn: () => getApi().notifications.list(page, pageSize),
    placeholderData: keepPreviousData,
  });
}

export function useMarkNotificationRead() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (id: string) => getApi().notifications.markRead(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
    },
  });
}

export function useMarkAllNotificationsRead() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: () => getApi().notifications.markAllRead(),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
    },
  });
}

export function useNotificationPreferences() {
  return useQuery({
    queryKey: queryKeys.notificationPreferences,
    queryFn: () => getApi().notifications.getPreferences(),
  });
}

export function useUpdateNotificationPreferences() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (
      data: Parameters<ReturnType<typeof getApi>["notifications"]["updatePreferences"]>[0]
    ) => getApi().notifications.updatePreferences(data),
    onSuccess: (updated) => {
      queryClient.setQueryData(queryKeys.notificationPreferences, updated);
    },
  });
}

/** The signed-in user's profile, including the budget cycle start day. */
export function useProfile() {
  return useQuery({
    queryKey: queryKeys.profile,
    queryFn: () => getApi().me.getProfile(),
    staleTime: 5 * 60_000,
  });
}

export function useUpdateProfile() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (data: { name?: string; username?: string; monthStartDay?: number }) =>
      getApi().me.updateProfile(data),
    onSuccess: (updated) => {
      queryClient.setQueryData(queryKeys.profile, (old: unknown) =>
        old ? { ...(old as object), ...updated } : old
      );
      // A changed cycle re-buckets every "this month" total.
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      queryClient.invalidateQueries({ queryKey: ["spaces"] });
    },
  });
}

/**
 * Import transactions from a CSV or JSON file. Everything the user can see is
 * derived from these queries, so invalidate the broad roots rather than trying
 * to patch every cached page.
 */
export function useImportTransactions() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (data: ImportInput) => getApi().importer.transactions(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["spaces"] });
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      queryClient.invalidateQueries({ queryKey: ["dues"] });
    },
  });
}

export function useUndoImport() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (ids: string[]) => getApi().transactions.bulkDelete(ids),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["spaces"] });
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      queryClient.invalidateQueries({ queryKey: ["dues"] });
    },
  });
}

export type {
  Debt,
  DebtCreateInput,
  DebtSettlement,
  DebtSettlementInput,
  DuesQuery,
  DuesSummary,
  Space,
  SpaceInput,
  SpaceUpdateInput,
  Transaction,
};
