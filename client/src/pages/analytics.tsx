import { useState, useMemo } from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Banknote,
  Calendar as CalendarIcon,
  CreditCard,
  Landmark,
  PieChart,
  TrendingDown,
  TrendingUp,
  Wallet,
} from "lucide-react";
import {
  DEFAULT_CURRENCY,
  DEFAULT_MONTH_START_DAY,
  PAYMENT_LABELS,
  type PaymentMethod,
} from "@ledg/shared";
import { motion, AnimatePresence } from "framer-motion";

import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { FilterChip } from "@/components/ui/filter-chip";
import { PageHeader } from "@/components/ui/page-header";
import { SectionHeading } from "@/components/ui/section-heading";
import { Segmented } from "@/components/ui/segmented";
import { DatePicker } from "@/components/ui/date-picker";
import { getCategoryMeta } from "@/lib/categories";
import { formatCurrency, localDateKey } from "@/lib/format";
import { cycleStart, formatCycleRange, isInCurrentCycle } from "@/lib/cycle";
import {
  useSpaces,
  useAnalyticsSummary,
  useAnalyticsRecurring,
  useAllData,
  useProfile,
} from "@/lib/queries";
import type { AnalyticsPeriod } from "@/lib/api";
import { InsightsCard } from "@/components/analytics/insights-card";
import { CategoryDrilldownSheet } from "@/components/analytics/category-drilldown-sheet";
import { RecurringCard } from "@/components/analytics/recurring-card";
import { SpendingTrendChart } from "@/components/analytics/spending-trend-chart";
import { cn } from "@/lib/utils";

// ─── Period selector options ──────────────────────────────────────────────────

const PERIOD_OPTIONS: { value: AnalyticsPeriod; label: string }[] = [
  { value: "today", label: "Today" },
  { value: "month", label: "Month" },
  { value: "3months", label: "3M" },
  { value: "all", label: "All" },
  { value: "custom", label: "Custom" },
];

const PAYMENT_ICONS: Record<PaymentMethod, typeof Banknote> = {
  cash: Banknote,
  card: CreditCard,
  bank_transfer: Landmark,
  wallet: Wallet,
};

// ─── Delta badge ──────────────────────────────────────────────────────────────

function DeltaBadge({
  delta,
  inverse = false,
}: {
  delta: number | null;
  inverse?: boolean;
}) {
  if (delta === null) return null;
  const isImprovement = inverse ? delta < 0 : delta > 0;
  // The arrow follows the number; the colour says whether that is good news.
  const Icon = delta < 0 ? TrendingDown : TrendingUp;
  return (
    <span
      aria-label={`${delta < 0 ? "Down" : "Up"} ${Math.abs(delta)} percent`}
      className={cn(
        "inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-semibold",
        isImprovement
          ? "bg-success/15 text-success"
          : "bg-destructive/15 text-destructive"
      )}
    >
      <Icon className="size-2.5" aria-hidden="true" />
      {Math.abs(delta)}%
    </span>
  );
}

// ─── Savings goal ring ────────────────────────────────────────────────────────

function SavingsRing({ income, expense }: { income: number; expense: number }) {
  const savings = Math.max(0, income - expense);
  const savingsRate = income > 0 ? Math.min(savings / income, 1) : 0;
  const circumference = 213.6; // 2π * 34
  const spendingArc = ((income - savings) / (income || 1)) * circumference;

  return (
    <div className="relative size-20 shrink-0">
      <svg viewBox="0 0 80 80" className="size-full -rotate-90">
        <circle
          cx="40"
          cy="40"
          r="34"
          fill="none"
          strokeWidth="8"
          className="stroke-muted/30"
        />
        <circle
          cx="40"
          cy="40"
          r="34"
          fill="none"
          strokeWidth="8"
          strokeLinecap="round"
          strokeDasharray={`${spendingArc} ${circumference}`}
          className="stroke-destructive transition-all duration-1000"
        />
        <circle
          cx="40"
          cy="40"
          r="34"
          fill="none"
          strokeWidth="8"
          strokeLinecap="round"
          strokeDasharray={`${circumference - spendingArc} ${circumference}`}
          strokeDashoffset={-spendingArc}
          className="stroke-success transition-all duration-1000"
        />
      </svg>
      <div className="absolute inset-0 flex items-center justify-center">
        <span className="text-[10px] font-bold text-muted-foreground">
          {Math.round(savingsRate * 100)}%
        </span>
      </div>
    </div>
  );
}

function getPeriodDisplayLabel(
  period: AnalyticsPeriod,
  dateFrom?: string,
  dateTo?: string,
  cycleLabel?: string
) {
  if (period === "today") return "today";
  if (period === "month") return cycleLabel ? cycleLabel : "this month";
  if (period === "3months") return "last 3 months";
  if (period === "year") return "this year";
  if (period === "all") return "all time";
  if (period === "custom") {
    if (dateFrom && dateTo && dateFrom === dateTo) {
      return `on ${dateFrom}`;
    }
    if (dateFrom && dateTo) {
      return `from ${dateFrom} to ${dateTo}`;
    }
    return "custom period";
  }
  return "selected period";
}

function getPeriodComparisonLabel(period: AnalyticsPeriod) {
  if (period === "today") return "vs yesterday";
  if (period === "month") return "vs last month";
  if (period === "3months") return "vs previous 3 months";
  if (period === "year") return "vs last year";
  return "vs previous period";
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function AnalyticsPage() {
  const currency = DEFAULT_CURRENCY;
  const todayStr = localDateKey(new Date());
  const { data: profile } = useProfile();
  const startDay = profile?.monthStartDay ?? DEFAULT_MONTH_START_DAY;
  const cycleStartStr = localDateKey(cycleStart(new Date(), startDay));
  const cycleLabel = formatCycleRange(startDay);

  const [period, setPeriod] = useState<AnalyticsPeriod>("month");
  const [selectedSpaceId, setSelectedSpaceId] = useState<string>("all");
  const [customFrom, setCustomFrom] = useState<string>(cycleStartStr);
  const [customTo, setCustomTo] = useState<string>(todayStr);
  const [drillCategory, setDrillCategory] = useState<string | null>(null);

  // Spaces
  const spacesQuery = useSpaces();
  const spaces = spacesQuery.data ?? [];

  // Server-computed analytics data (supports "all" or specific spaceId)
  const summaryQ = useAnalyticsSummary(
    selectedSpaceId,
    period,
    period === "custom" ? customFrom : undefined,
    period === "custom" ? customTo : undefined
  );
  const recurringQ = useAnalyticsRecurring(selectedSpaceId);

  // Raw transactions (needed for drill-down sheet)
  const allData = useAllData();
  const { transactions } = allData;

  const isLoading = spacesQuery.isLoading || summaryQ.isLoading;
  const summary = summaryQ.data;
  const recurring = recurringQ.data ?? [];

  // Filter transactions according to selected period and space for category drilldown sheet
  const filteredTransactions = useMemo(() => {
    let list = transactions;
    if (selectedSpaceId !== "all") {
      list = list.filter((t) => t.spaceId === selectedSpaceId);
    }
    if (!list.length) return [];
    const now = new Date();

    if (period === "today") {
      const todayDate = localDateKey(new Date());
      return list.filter((t) => localDateKey(t.date) === todayDate);
    }
    if (period === "custom") {
      const from = customFrom ? new Date(customFrom) : null;
      if (from) from.setHours(0, 0, 0, 0);
      const to = customTo ? new Date(customTo) : from;
      if (to) to.setHours(23, 59, 59, 999);

      return list.filter((t) => {
        const d = new Date(t.date);
        if (from && d < from) return false;
        if (to && d > to) return false;
        return true;
      });
    }
    if (period === "month") {
      return list.filter((t) => isInCurrentCycle(t.date, startDay));
    }
    if (period === "3months") {
      const threeMonthsAgo = new Date(now.getFullYear(), now.getMonth() - 2, 1);
      return list.filter((t) => new Date(t.date) >= threeMonthsAgo);
    }
    if (period === "year") {
      const yearStart = new Date(now.getFullYear(), 0, 1);
      return list.filter((t) => new Date(t.date) >= yearStart);
    }
    return list;
  }, [transactions, selectedSpaceId, period, customFrom, customTo, todayStr, startDay]);

  // ── Loading skeleton ────────────────────────────────────────────────────────
  if (isLoading) {
    return (
      <div className="flex flex-col gap-5">
        <Skeleton className="h-8 w-32" />
        <Skeleton className="h-10 w-full rounded-2xl" />
        <Skeleton className="h-32 w-full rounded-3xl" />
        <Skeleton className="h-48 w-full rounded-3xl" />
      </div>
    );
  }

  if (!summary) {
    return (
      <div className="flex flex-col gap-5">
        <PageHeader
          eyebrow="Analysis"
          title="Insights"
          description="Income, spending and savings · loans excluded"
        />

        <Segmented options={PERIOD_OPTIONS} value={period} onChange={setPeriod} />

        <ErrorState
          title="Couldn't load insights"
          description="No totals are shown because the request did not finish. Your data is still there."
          error={summaryQ.error}
          onRetry={summaryQ.refetch}
          isRetrying={summaryQ.isFetching}
        />
      </div>
    );
  }

  const totalIncome = summary.current.totalIncome;
  const totalExpense = summary.current.totalExpense;
  const transactionCount = summary.current.transactionCount;
  const savingsRate =
    totalIncome > 0 ? Math.max(0, ((totalIncome - totalExpense) / totalIncome) * 100) : 0;

  const displayPeriod = getPeriodDisplayLabel(period, customFrom, customTo, cycleLabel);
  const compLabel = getPeriodComparisonLabel(period);

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        eyebrow="Analysis"
        title="Insights"
        description="Income, spending and savings · loans excluded"
      />

      {spacesQuery.isError ? (
        <ErrorState
          contained={false}
          className="py-2"
          title="Couldn't load your spaces"
          description="The space filter is unavailable, but totals for all spaces are still shown."
          error={spacesQuery.error}
          onRetry={spacesQuery.refetch}
          isRetrying={spacesQuery.isFetching}
        />
      ) : null}

      {/* ── Space selector (if user has spaces) ── */}
      {spaces.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          <FilterChip
            active={selectedSpaceId === "all"}
            onClick={() => setSelectedSpaceId("all")}
          >
            All spaces
          </FilterChip>
          {spaces.map((s) => (
            <FilterChip
              key={s.id}
              active={selectedSpaceId === s.id}
              onClick={() => setSelectedSpaceId(s.id)}
            >
              {s.name}
            </FilterChip>
          ))}
        </div>
      )}

      {/* ── Period Selector ── */}
      <Segmented options={PERIOD_OPTIONS} value={period} onChange={setPeriod} />

      {/* ── Custom Date Range Filter ── */}
      <AnimatePresence>
        {period === "custom" && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.2 }}
            className="relative z-20"
          >
            <Card className="rounded-3xl p-4 bg-muted/40 border-border/60 overflow-visible">
              <div className="flex items-center gap-2 mb-3 text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                <CalendarIcon className="size-3.5" />
                Custom Date Filter
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] font-medium text-muted-foreground mb-1 block">
                    From Date
                  </label>
                  <DatePicker
                    value={customFrom}
                    onChange={(val) => {
                      setCustomFrom(val);
                      if (val > customTo) setCustomTo(val);
                    }}
                    placeholder="Start date"
                    side="bottom"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-medium text-muted-foreground mb-1 block">
                    To Date
                  </label>
                  <DatePicker
                    value={customTo}
                    onChange={(val) => {
                      setCustomTo(val);
                      if (val < customFrom) setCustomFrom(val);
                    }}
                    placeholder="End date"
                    side="bottom"
                  />
                </div>
              </div>
              <div className="mt-3 flex items-center justify-between text-xs text-muted-foreground pt-2 border-t border-border/30">
                <span>
                  {customFrom === customTo ? "Viewing single day" : "Viewing date range"}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setCustomFrom(cycleStartStr);
                    setCustomTo(todayStr);
                  }}
                  className="font-medium text-primary hover:underline text-xs"
                >
                  Reset to today
                </button>
              </div>
            </Card>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── Empty state for no transactions in selected period ── */}
      {transactionCount === 0 ? (
        <Card className="rounded-3xl p-2 border border-border/60">
          <EmptyState
            icon={<PieChart className="size-7" />}
            title="No data for this period"
            description={`No transactions found ${displayPeriod}. Try selecting a different period or add new transactions.`}
          />
        </Card>
      ) : (
        <>
          {/* ── Income / Expense cards ── */}
          <section className="grid grid-cols-2 gap-3">
            <Card
              variant="raised"
              className="relative flex flex-col gap-2 overflow-hidden rounded-3xl p-5"
            >
              <span className="pointer-events-none absolute inset-x-0 top-0 h-20 bg-linear-to-b from-success/10 to-transparent" />
              <span className="relative flex size-10 items-center justify-center rounded-2xl bg-success/12 text-success ring-1 ring-success/20 ring-inset shadow-xs">
                <ArrowDownLeft className="size-5" />
              </span>
              <div className="relative">
                <p className="text-[0.65rem] font-bold uppercase tracking-[0.14em] text-muted-foreground">
                  Income
                </p>
                <p className="mt-0.5 text-xl font-extrabold tracking-tight tabular-nums">
                  {formatCurrency(totalIncome, currency)}
                </p>
                {summary?.deltas.income !== null && (
                  <div className="mt-1.5 flex items-center gap-1.5">
                    <DeltaBadge delta={summary?.deltas.income ?? null} />
                    <span className="text-[10px] text-muted-foreground">{compLabel}</span>
                  </div>
                )}
              </div>
            </Card>
            <Card
              variant="raised"
              className="relative flex flex-col gap-2 overflow-hidden rounded-3xl p-5"
            >
              <span className="pointer-events-none absolute inset-x-0 top-0 h-20 bg-linear-to-b from-destructive/10 to-transparent" />
              <span className="relative flex size-10 items-center justify-center rounded-2xl bg-destructive/12 text-destructive ring-1 ring-destructive/20 ring-inset shadow-xs">
                <ArrowUpRight className="size-5" />
              </span>
              <div className="relative">
                <p className="text-[0.65rem] font-bold uppercase tracking-[0.14em] text-muted-foreground">
                  Expenses
                </p>
                <p className="mt-0.5 text-xl font-extrabold tracking-tight tabular-nums">
                  {formatCurrency(totalExpense, currency)}
                </p>
                {summary?.deltas.expense !== null && (
                  <div className="mt-1.5 flex items-center gap-1.5">
                    <DeltaBadge delta={summary?.deltas.expense ?? null} inverse />
                    <span className="text-[10px] text-muted-foreground">{compLabel}</span>
                  </div>
                )}
              </div>
            </Card>
          </section>

          {/* ── Savings rate ring ── */}
          <Card variant="raised" className="rounded-3xl p-5">
            <div className="flex items-center justify-between">
              <div>
                <p
                  className="text-[0.65rem] font-bold uppercase tracking-[0.14em] text-muted-foreground"
                  title="Savings rate = (income − expenses) ÷ income for the selected period. Loans excluded."
                >
                  Savings rate
                </p>
                <p className="mt-1 text-3xl font-extrabold tracking-tight tabular-nums">
                  {Math.round(savingsRate)}%
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  of income saved {displayPeriod}
                </p>
              </div>
              <SavingsRing income={totalIncome} expense={totalExpense} />
            </div>
            <div className="mt-4 flex items-center justify-center gap-4 rounded-2xl border border-border/40 bg-muted/30 px-3 py-2.5 shadow-elev-inset">
              <div className="flex items-center gap-1.5">
                <span className="size-2.5 rounded-full bg-success shadow-[0_0_0_3px_color-mix(in_oklch,var(--success)_15%,transparent)]" />
                <span className="text-[10px] text-muted-foreground">
                  Saved{" "}
                  {formatCurrency(Math.max(0, totalIncome - totalExpense), currency)}
                </span>
              </div>
              <div className="h-3 w-px bg-border/60" />
              <div className="flex items-center gap-1.5">
                <span className="size-2.5 rounded-full bg-destructive shadow-[0_0_0_3px_color-mix(in_oklch,var(--destructive)_15%,transparent)]" />
                <span className="text-[10px] text-muted-foreground">
                  Spent {formatCurrency(totalExpense, currency)}
                </span>
              </div>
            </div>
          </Card>

          {/* ── Spending trend ── */}
          {summary && (
            <SpendingTrendChart
              points={summary.trend}
              granularity={summary.trendGranularity}
            />
          )}

          {/* ── Quick Insights ── */}
          {summary && summary.insights.length > 0 && (
            <InsightsCard insights={summary.insights} />
          )}

          {/* ── Expense by Category (clickable drill-down) ── */}
          {(summary?.byExpenseCategory.length ?? 0) > 0 && (
            <section>
              <SectionHeading
                title="Spending by category"
                icon={<PieChart className="size-3" />}
              />
              <Card className="flex flex-col gap-4 p-5">
                {summary!.byExpenseCategory.map(({ category, amount, count }) => {
                  const meta = getCategoryMeta(category, "expense");
                  const Icon = meta.icon;
                  const percentage = totalExpense > 0 ? (amount / totalExpense) * 100 : 0;

                  return (
                    <motion.button
                      key={category}
                      whileTap={{ scale: 0.98 }}
                      className="flex w-full items-center gap-3 text-left transition-opacity hover:opacity-80"
                      onClick={() => setDrillCategory(category)}
                    >
                      <span
                        className="flex size-10 shrink-0 items-center justify-center rounded-2xl"
                        style={{
                          backgroundColor: `${meta.color}1f`,
                          color: meta.color,
                        }}
                      >
                        <Icon className="size-4.5" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-2">
                          <p className="text-sm font-medium truncate">{category}</p>
                          <p className="text-sm font-semibold tabular-nums shrink-0">
                            {formatCurrency(amount, currency)}
                          </p>
                        </div>
                        <div className="flex items-center gap-2 mt-1">
                          <div className="flex-1 h-1.5 rounded-full bg-muted/50 overflow-hidden">
                            <motion.div
                              className="h-full rounded-full"
                              initial={{ width: 0 }}
                              animate={{ width: `${Math.min(percentage, 100)}%` }}
                              transition={{ duration: 0.6, ease: "easeOut" }}
                              style={{ backgroundColor: meta.color }}
                            />
                          </div>
                          <span className="text-[10px] font-medium text-muted-foreground tabular-nums shrink-0">
                            {Math.round(percentage)}%
                          </span>
                        </div>
                        <p className="text-xs text-muted-foreground mt-0.5">
                          {count} transaction{count === 1 ? "" : "s"} · tap to explore
                        </p>
                      </div>
                    </motion.button>
                  );
                })}
              </Card>
            </section>
          )}

          {/* ── Income by Category ── */}
          {(summary?.byIncomeCategory.length ?? 0) > 0 && (
            <section>
              <SectionHeading
                title="Income by category"
                icon={<Banknote className="size-3" />}
              />
              <Card className="flex flex-col gap-4 p-5">
                {summary!.byIncomeCategory.map(({ category, amount, count }) => {
                  const meta = getCategoryMeta(category, "income");
                  const Icon = meta.icon;
                  const percentage = totalIncome > 0 ? (amount / totalIncome) * 100 : 0;

                  return (
                    <div key={category} className="flex items-center gap-3">
                      <span
                        className="flex size-10 shrink-0 items-center justify-center rounded-2xl"
                        style={{
                          backgroundColor: `${meta.color}1f`,
                          color: meta.color,
                        }}
                      >
                        <Icon className="size-4.5" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-2">
                          <p className="text-sm font-medium truncate">{category}</p>
                          <p className="text-sm font-semibold tabular-nums shrink-0">
                            {formatCurrency(amount, currency)}
                          </p>
                        </div>
                        <div className="flex items-center gap-2 mt-1">
                          <div className="flex-1 h-1.5 rounded-full bg-muted/50 overflow-hidden">
                            <div
                              className="h-full rounded-full transition-all duration-1000"
                              style={{
                                width: `${Math.min(percentage, 100)}%`,
                                backgroundColor: meta.color,
                              }}
                            />
                          </div>
                          <span className="text-[10px] font-medium text-muted-foreground tabular-nums shrink-0">
                            {Math.round(percentage)}%
                          </span>
                        </div>
                        <p className="text-xs text-muted-foreground mt-0.5">
                          {count} transaction{count === 1 ? "" : "s"}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </Card>
            </section>
          )}

          {/* ── Payment methods ── */}
          {(summary?.byPaymentMethod.length ?? 0) > 0 && (
            <section>
              <SectionHeading
                title="Payment methods"
                icon={<CreditCard className="size-3" />}
              />
              <Card className="flex flex-col gap-4 p-5">
                {summary!.byPaymentMethod.map(({ method, amount, count }) => {
                  const key = method as PaymentMethod;
                  const Icon = PAYMENT_ICONS[key] ?? Wallet;
                  const label = PAYMENT_LABELS[key] ?? method;
                  const percentage = totalExpense > 0 ? (amount / totalExpense) * 100 : 0;

                  return (
                    <div key={method} className="flex items-center gap-3">
                      <span className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                        <Icon className="size-4.5" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-2">
                          <p className="text-sm font-medium truncate">{label}</p>
                          <p className="text-sm font-semibold tabular-nums shrink-0">
                            {formatCurrency(amount, currency)}
                          </p>
                        </div>
                        <div className="flex items-center gap-2 mt-1">
                          <div className="flex-1 h-1.5 rounded-full bg-muted/50 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-primary transition-all duration-1000"
                              style={{ width: `${Math.min(percentage, 100)}%` }}
                            />
                          </div>
                          <span className="text-[10px] font-medium text-muted-foreground tabular-nums shrink-0">
                            {Math.round(percentage)}%
                          </span>
                        </div>
                        <p className="text-xs text-muted-foreground mt-0.5">
                          {count} transaction{count === 1 ? "" : "s"}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </Card>
            </section>
          )}

          {/* ── Recurring Transactions ── */}
          {recurringQ.isError ? (
            <ErrorState
              contained={false}
              className="rounded-3xl border border-border/60 py-4"
              title="Couldn't load recurring transactions"
              description="The rest of this page is unaffected."
              error={recurringQ.error}
              onRetry={recurringQ.refetch}
              isRetrying={recurringQ.isFetching}
            />
          ) : !recurringQ.isLoading ? (
            <RecurringCard groups={recurring} />
          ) : null}
        </>
      )}

      {/* ── Category drill-down sheet (using period-filtered transactions) ── */}
      <CategoryDrilldownSheet
        open={!!drillCategory}
        onOpenChange={(open) => {
          if (!open) setDrillCategory(null);
        }}
        category={drillCategory}
        transactions={filteredTransactions}
        error={allData.error}
        onRetry={allData.refetch}
      />
    </div>
  );
}
