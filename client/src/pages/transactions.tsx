import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  Search,
  SlidersHorizontal,
  Download,
  Upload,
  Plus,
  ReceiptText,
  SearchX,
  X,
} from "lucide-react";
import { DEFAULT_CURRENCY, type TransactionType, type Transaction } from "@ledg/shared";
import { motion, AnimatePresence } from "framer-motion";
import { toast } from "@/lib/toast";

import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { SwipeableTransactionItem } from "@/components/transactions/swipeable-transaction-item";
import { DeleteTransactionSheet } from "@/components/transactions/delete-transaction-sheet";
import { ImportTransactionsSheet } from "@/components/settings/import-transactions-sheet";
import { Button } from "@/components/ui/button";
import { FilterChip } from "@/components/ui/filter-chip";
import { PageHeader } from "@/components/ui/page-header";
import { Segmented } from "@/components/ui/segmented";
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
} from "@/components/ui/pagination";
import {
  useSpaces,
  useFilteredAllTransactions,
  fetchAllFilteredTransactions,
} from "@/lib/queries";
import { formatCurrency, relativeDay, localDateKey } from "@/lib/format";
import { exportTransactionsToCSV } from "@/lib/export";
import { getApi } from "@/lib/api";
import { useTransactionForm } from "@/lib/transaction-form";
import { useVoice } from "@/components/voice/voice-provider";
import { cn } from "@/lib/utils";
import { FadeInStagger, FadeInItem } from "@/components/common/page-transition";

type TypeFilter = "all" | TransactionType;

const TYPE_FILTERS: { value: TypeFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "expense", label: "Expense" },
  { value: "income", label: "Income" },
];

const PAGE_SIZE = 20;
const SEARCH_DEBOUNCE_MS = 350;

function formatDayBalance(items: { type: TransactionType; amount: number }[]) {
  const net = items.reduce((sum, t) => {
    if (t.type === "income") return sum + t.amount;
    if (t.type === "expense") return sum - t.amount;
    return sum;
  }, 0);
  if (net === 0) return "";
  return `${net > 0 ? "+" : "−"}${formatCurrency(Math.abs(net), DEFAULT_CURRENCY)}`;
}

export default function TransactionsPage() {
  const spacesQuery = useSpaces();
  const spaces = spacesQuery.data ?? [];
  const { openEdit } = useTransactionForm();
  const { openVoice } = useVoice();
  const [searchParams, setSearchParams] = useSearchParams();
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<TypeFilter>("all");
  const [spaceFilter, setSpaceFilter] = useState(
    () => searchParams.get("space") ?? "all"
  );
  const [showFilters, setShowFilters] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const [deleteTarget, setDeleteTarget] = useState<Transaction | null>(null);
  const [importSheetOpen, setImportSheetOpen] = useState(false);
  const [highlightTxnId, setHighlightTxnId] = useState<string | null>(null);
  const handledTxnRef = useRef<string | null>(null);
  const fetchingTxnRef = useRef<string | null>(null);

  // Server-side search: debounce raw input before it hits the query key
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search.trim());
      setCurrentPage(1);
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [search]);

  // Server-side filters — changing any of them resets to the first page
  const filters = useMemo(
    () => ({
      type: typeFilter,
      spaceId: spaceFilter,
      keyword: debouncedSearch || undefined,
    }),
    [typeFilter, spaceFilter, debouncedSearch]
  );

  const transactionsQuery = useFilteredAllTransactions(currentPage, PAGE_SIZE, filters);
  const items = useMemo(
    () => transactionsQuery.data?.items ?? [],
    [transactionsQuery.data]
  );
  const total = transactionsQuery.data?.total ?? 0;
  const totalPages = Math.max(1, transactionsQuery.data?.totalPages ?? 1);
  const safePage = Math.min(currentPage, totalPages);
  const hasActiveFilters =
    Boolean(debouncedSearch) || typeFilter !== "all" || spaceFilter !== "all";

  const groups = useMemo(() => {
    const map = new Map<string, typeof items>();
    for (const t of items) {
      const key = localDateKey(t.date);
      const list = map.get(key) ?? [];
      list.push(t);
      map.set(key, list);
    }
    return [...map.entries()];
  }, [items]);

  // Deep link from a due: /transactions?space=<id>&txn=<id>. Apply the space
  // filter first, then open the exact row once it is available.
  useEffect(() => {
    const spaceId = searchParams.get("space");
    if (!spaceId) return;
    setSpaceFilter(spaceId);
    setCurrentPage(1);
  }, [searchParams]);

  useEffect(() => {
    const txnId = searchParams.get("txn");
    if (!txnId || handledTxnRef.current === txnId) return;
    if (transactionsQuery.isPending) return;
    if (fetchingTxnRef.current === txnId) return;

    const clearTxn = () => {
      handledTxnRef.current = txnId;
      const next = new URLSearchParams(searchParams);
      next.delete("txn");
      setSearchParams(next, { replace: true });
    };

    // A dues entry opens edit -> which redirects back to the due. A deep link
    // from that same due should instead reveal the ledger row in place.
    const revealOrEdit = (transaction: Transaction) => {
      if (transaction.source === "dues") {
        setHighlightTxnId(transaction.id);
        return;
      }
      openEdit(transaction, transaction.spaceId);
    };

    const match = items.find((t) => t.id === txnId);
    if (match) {
      clearTxn();
      revealOrEdit(match);
      return;
    }

    const spaceId = searchParams.get("space");
    if (!spaceId || spaceId === "all") {
      clearTxn();
      return;
    }

    fetchingTxnRef.current = txnId;
    let cancelled = false;
    void (async () => {
      try {
        const transaction = await getApi().transactions.get(spaceId, txnId);
        if (cancelled) return;
        clearTxn();
        revealOrEdit(transaction);
      } catch {
        // The list is already filtered to the space; leave the user there.
        if (!cancelled) clearTxn();
      } finally {
        if (fetchingTxnRef.current === txnId) fetchingTxnRef.current = null;
      }
    })();

    return () => {
      cancelled = true;
      if (fetchingTxnRef.current === txnId) fetchingTxnRef.current = null;
    };
  }, [items, searchParams, transactionsQuery.isPending, openEdit, setSearchParams]);

  useEffect(() => {
    if (!highlightTxnId) return;

    document
      .getElementById(`txn-${highlightTxnId}`)
      ?.scrollIntoView({ behavior: "smooth", block: "center" });

    const timer = window.setTimeout(() => setHighlightTxnId(null), 2600);
    return () => window.clearTimeout(timer);
  }, [highlightTxnId, items]);

  const handleExportCSV = async () => {
    try {
      const all = await fetchAllFilteredTransactions(filters);
      exportTransactionsToCSV(all, spaces, "all-transactions.csv");
      toast.success(`Exported ${all.length} transactions`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Export failed");
    }
  };

  return (
    <FadeInStagger className="flex flex-col gap-5">
      <FadeInItem>
        <PageHeader
          eyebrow="Ledger"
          title="Activity"
          description={
            transactionsQuery.isPending
              ? "Loading…"
              : transactionsQuery.isError
                ? "Couldn't load activity"
                : `${total} transaction${total === 1 ? "" : "s"}`
          }
          action={
            <div className="flex items-center gap-2">
              <Button
                aria-label="Export CSV"
                title="Export CSV"
                variant="outline"
                size="icon"
                onClick={handleExportCSV}
                className="rounded-full"
              >
                <Download className="size-4" />
              </Button>
              <Button
                aria-label="Import transactions"
                title="Import transactions"
                variant="outline"
                size="icon"
                onClick={() => setImportSheetOpen(true)}
                className="rounded-full"
              >
                <Upload className="size-4" />
              </Button>
              <Button
                aria-label="Show Filters"
                variant={hasActiveFilters ? "default" : "outline"}
                size="icon"
                onClick={() => setShowFilters((v) => !v)}
                className="rounded-full"
              >
                <SlidersHorizontal className="size-4" />
              </Button>
            </div>
          }
        />
      </FadeInItem>

      <FadeInItem>
        <label className="relative block">
          <Search className="pointer-events-none absolute left-4 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search notes, categories…"
            className="pl-10"
          />
        </label>
      </FadeInItem>

      <FadeInItem>
        <Segmented
          options={TYPE_FILTERS}
          value={typeFilter}
          onChange={(val) => {
            setTypeFilter(val);
            setCurrentPage(1);
          }}
        />
      </FadeInItem>

      <AnimatePresence>
        {showFilters && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.2 }}
            className="overflow-hidden"
          >
            <div className="flex flex-wrap gap-1.5 pt-1">
              <FilterChip
                active={spaceFilter === "all"}
                onClick={() => {
                  setSpaceFilter("all");
                  setCurrentPage(1);
                }}
              >
                All spaces
              </FilterChip>
              {spaces.map((s) => (
                <FilterChip
                  key={s.id}
                  active={spaceFilter === s.id}
                  onClick={() => {
                    setSpaceFilter(s.id);
                    setCurrentPage(1);
                  }}
                >
                  {s.name}
                </FilterChip>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {transactionsQuery.isPending ? (
        <div className="flex flex-col gap-3">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-16 w-full rounded-3xl" />
          ))}
        </div>
      ) : transactionsQuery.isError ? (
        <FadeInItem>
          <ErrorState
            title="Couldn't load transactions"
            description="Your activity is hidden until the request succeeds. Nothing has been deleted."
            error={transactionsQuery.error}
            onRetry={transactionsQuery.refetch}
            isRetrying={transactionsQuery.isFetching}
          />
        </FadeInItem>
      ) : groups.length === 0 ? (
        <FadeInItem>
          <Card className="rounded-3xl p-2 border border-border/60">
            <EmptyState
              icon={
                hasActiveFilters ? (
                  <SearchX className="size-7" />
                ) : (
                  <ReceiptText className="size-7" />
                )
              }
              title={
                hasActiveFilters ? "No matching transactions" : "No transactions yet"
              }
              description={
                hasActiveFilters
                  ? "No transactions match your current search or filters."
                  : "Start recording your expenses and income to see them here."
              }
              action={
                hasActiveFilters ? (
                  <Button
                    variant="outline"
                    className="rounded-full"
                    onClick={() => {
                      setSearch("");
                      setDebouncedSearch("");
                      setTypeFilter("all");
                      setSpaceFilter("all");
                      setCurrentPage(1);
                    }}
                  >
                    <X className="size-4 mr-2" />
                    Clear filters
                  </Button>
                ) : (
                  <Button onClick={() => openVoice()} className="rounded-full">
                    <Plus className="size-4 mr-2" />
                    Add transaction
                  </Button>
                )
              }
            />
          </Card>
        </FadeInItem>
      ) : (
        <div className="flex flex-col gap-6">
          {groups.map(([day, dayItems]) => (
            <FadeInItem key={day}>
              <section className="flex flex-col gap-2">
                <div className="flex items-center justify-between px-1">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    {relativeDay(day)}
                  </h3>
                  <span className="text-xs tabular-nums text-muted-foreground">
                    {formatDayBalance(dayItems)}
                  </span>
                </div>
                <div className="flex flex-col gap-2">
                  {dayItems.map((t) => (
                    <div
                      key={t.id}
                      id={`txn-${t.id}`}
                      className={cn(
                        "rounded-3xl transition-shadow duration-300",
                        highlightTxnId === t.id &&
                          "ring-2 ring-primary ring-offset-2 ring-offset-background"
                      )}
                    >
                      <SwipeableTransactionItem
                        transaction={t}
                        currency={DEFAULT_CURRENCY}
                        onClick={() => openEdit(t, t.spaceId)}
                        onRequestDelete={() => setDeleteTarget(t)}
                      />
                    </div>
                  ))}
                </div>
              </section>
            </FadeInItem>
          ))}

          {/* Pagination Controls */}
          {totalPages > 1 && (
            <FadeInItem>
              <div className="flex flex-col items-center gap-2 pt-2">
                <p className="text-xs text-muted-foreground">
                  Page {safePage} of {totalPages} ({total} total)
                </p>
                <Pagination>
                  <PaginationContent>
                    <PaginationItem>
                      <PaginationPrevious
                        onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                        disabled={safePage <= 1}
                      />
                    </PaginationItem>
                    {Array.from({ length: totalPages }, (_, i) => i + 1).map((p) => {
                      if (
                        p === 1 ||
                        p === totalPages ||
                        (p >= safePage - 1 && p <= safePage + 1)
                      ) {
                        return (
                          <PaginationItem key={p}>
                            <PaginationLink
                              isActive={p === safePage}
                              onClick={() => setCurrentPage(p)}
                            >
                              {p}
                            </PaginationLink>
                          </PaginationItem>
                        );
                      }
                      return null;
                    })}
                    <PaginationItem>
                      <PaginationNext
                        onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                        disabled={safePage >= totalPages}
                      />
                    </PaginationItem>
                  </PaginationContent>
                </Pagination>
              </div>
            </FadeInItem>
          )}
        </div>
      )}

      <DeleteTransactionSheet
        transaction={deleteTarget}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
      />

      <ImportTransactionsSheet open={importSheetOpen} onOpenChange={setImportSheetOpen} />
    </FadeInStagger>
  );
}
