import { and, count, desc, eq, gte, inArray, lte, ne, sql, type SQL } from "drizzle-orm";

import { db } from "../../db/client.js";
import { transactions } from "../../db/schema.js";

export interface DateRange {
  from?: Date;
  to?: Date;
}

export interface SummaryTotals {
  totalIncome: number;
  totalExpense: number;
  count: number;
}

export interface CategoryBreakdown {
  category: string;
  amount: number;
  count: number;
}

export interface PaymentMethodBreakdown {
  method: string;
  amount: number;
  count: number;
}

export interface RecurringGroup {
  key: string; // note or category fingerprint
  category: string;
  note: string;
  amount: number;
  count: number;
  totalSpent: number;
  lastDate: Date;
}

export interface RecentTransaction {
  id: string;
  spaceId: string;
  category: string;
  type: string;
  amount: number;
  note: string;
  date: Date;
  paymentMethod: string | null;
  source: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface DashboardData {
  allTime: SummaryTotals;
  month: SummaryTotals;
  expenseCategories: CategoryBreakdown[];
  incomeCategories: CategoryBreakdown[];
  paymentMethods: PaymentMethodBreakdown[];
  recentTransactions: RecentTransaction[];
}

export interface AnalyticsSummaryData {
  current: SummaryTotals;
  previous: SummaryTotals;
  currentExpenseCategories: CategoryBreakdown[];
  previousExpenseCategories: CategoryBreakdown[];
  currentIncomeCategories: CategoryBreakdown[];
  paymentMethods: PaymentMethodBreakdown[];
  trend: TrendPoint[];
}

export type TrendGranularity = "hour" | "day" | "month";

export interface TrendPoint {
  /** Bucket key in the app timezone: `YYYY-MM-DDTHH:00`, `YYYY-MM-DD`, or `YYYY-MM`. */
  key: string;
  income: number;
  expense: number;
}

const ZERO_TOTALS: SummaryTotals = { totalIncome: 0, totalExpense: 0, count: 0 };

// Fixed app timezone (Asia/Kathmandu, UTC+05:45, no DST). Postgres resolves the
// name so the buckets stay aligned with the JS boundary helpers in the service.
const APP_TZ = "Asia/Kathmandu";

function spaceFilter(spaceIds: string[]): SQL {
  return inArray(transactions.spaceId, spaceIds);
}

function rangeFilters(range?: DateRange): SQL[] {
  const filters: SQL[] = [];
  if (range?.from) filters.push(gte(transactions.date, range.from));
  if (range?.to) filters.push(lte(transactions.date, range.to));
  return filters;
}

/**
 * Dues-linked entries are loan principal/settlement movements, not operating
 * income or spending. Keep them out of every P&L total so budgets, savings
 * rate and deltas agree with the category breakdowns (which already exclude
 * them). `count` still includes every row so empty states and transaction
 * counts remain accurate.
 */
async function summaryTotals(
  spaceIds: string[],
  range?: DateRange
): Promise<SummaryTotals> {
  if (spaceIds.length === 0) return ZERO_TOTALS;

  const [row] = await db
    .select({
      totalIncome: sql<number>`coalesce(sum(case when ${transactions.type} = 'income' and ${transactions.source} <> 'dues' then ${transactions.amount} else 0 end), 0)::float8`,
      totalExpense: sql<number>`coalesce(sum(case when ${transactions.type} = 'expense' and ${transactions.source} <> 'dues' then ${transactions.amount} else 0 end), 0)::float8`,
      count: count(),
    })
    .from(transactions)
    .where(and(spaceFilter(spaceIds), ...rangeFilters(range)));

  return row ?? ZERO_TOTALS;
}

async function categoryBreakdown(
  spaceIds: string[],
  range: DateRange | undefined,
  type: "expense" | "income"
): Promise<CategoryBreakdown[]> {
  if (spaceIds.length === 0) return [];

  const total = sql<number>`sum(${transactions.amount})::float8`;

  return db
    .select({
      category: transactions.category,
      amount: total,
      count: count(),
    })
    .from(transactions)
    .where(
      and(
        spaceFilter(spaceIds),
        ...rangeFilters(range),
        eq(transactions.type, type),
        ne(transactions.source, "dues")
      )
    )
    .groupBy(transactions.category)
    .orderBy(desc(total));
}

async function paymentMethodBreakdown(
  spaceIds: string[],
  range?: DateRange
): Promise<PaymentMethodBreakdown[]> {
  if (spaceIds.length === 0) return [];

  const method = sql<string>`coalesce(${transactions.paymentMethod}, 'cash')`;
  const total = sql<number>`sum(${transactions.amount})::float8`;

  return db
    .select({
      method,
      amount: total,
      count: count(),
    })
    .from(transactions)
    .where(
      and(
        spaceFilter(spaceIds),
        ...rangeFilters(range),
        eq(transactions.type, "expense"),
        ne(transactions.source, "dues")
      )
    )
    .groupBy(method)
    .orderBy(desc(total));
}

function trendBucket(granularity: TrendGranularity): SQL<string> {
  const format =
    granularity === "hour"
      ? 'YYYY-MM-DD"T"HH24:00'
      : granularity === "month"
        ? "YYYY-MM"
        : "YYYY-MM-DD";

  return sql<string>`to_char(${transactions.date} at time zone ${APP_TZ}, ${format})`;
}

async function trendPoints(
  spaceIds: string[],
  range: DateRange | undefined,
  granularity: TrendGranularity
): Promise<TrendPoint[]> {
  if (spaceIds.length === 0) return [];

  const bucket = trendBucket(granularity);

  return (
    db
      .select({
        key: bucket,
        income: sql<number>`coalesce(sum(case when ${transactions.type} = 'income' then ${transactions.amount} else 0 end), 0)::float8`,
        expense: sql<number>`coalesce(sum(case when ${transactions.type} = 'expense' then ${transactions.amount} else 0 end), 0)::float8`,
      })
      .from(transactions)
      .where(
        and(
          spaceFilter(spaceIds),
          ...rangeFilters(range),
          ne(transactions.source, "dues")
        )
      )
      // Group by the select-list ordinal so the parameterized `to_char`
      // expression is guaranteed to match the projected bucket.
      .groupBy(sql`1`)
      .orderBy(sql`1`)
  );
}

// ─── Dashboard ──────────────────────────────────────────────────────────────

export async function getDashboardData(
  spaceIds: string[],
  monthStart: Date
): Promise<DashboardData> {
  if (spaceIds.length === 0) {
    return {
      allTime: ZERO_TOTALS,
      month: ZERO_TOTALS,
      expenseCategories: [],
      incomeCategories: [],
      paymentMethods: [],
      recentTransactions: [],
    };
  }

  const [
    allTime,
    month,
    expenseCategories,
    incomeCategories,
    paymentMethods,
    recentTransactions,
  ] = await Promise.all([
    summaryTotals(spaceIds),
    summaryTotals(spaceIds, { from: monthStart }),
    categoryBreakdown(spaceIds, { from: monthStart }, "expense"),
    categoryBreakdown(spaceIds, { from: monthStart }, "income"),
    paymentMethodBreakdown(spaceIds, { from: monthStart }),
    db
      .select({
        id: transactions.id,
        spaceId: transactions.spaceId,
        category: transactions.category,
        type: transactions.type,
        amount: transactions.amount,
        note: transactions.note,
        date: transactions.date,
        paymentMethod: transactions.paymentMethod,
        source: transactions.source,
        createdAt: transactions.createdAt,
        updatedAt: transactions.updatedAt,
      })
      .from(transactions)
      .where(spaceFilter(spaceIds))
      .orderBy(desc(transactions.date))
      .limit(5),
  ]);

  return {
    allTime,
    month,
    expenseCategories,
    incomeCategories,
    paymentMethods,
    recentTransactions,
  };
}

// ─── Analytics summary ──────────────────────────────────────────────────────

export async function getAnalyticsSummaryData(
  spaceIds: string[],
  range: DateRange,
  previousRange: DateRange,
  granularity: TrendGranularity = "day"
): Promise<AnalyticsSummaryData> {
  if (spaceIds.length === 0) {
    return {
      current: ZERO_TOTALS,
      previous: ZERO_TOTALS,
      currentExpenseCategories: [],
      previousExpenseCategories: [],
      currentIncomeCategories: [],
      paymentMethods: [],
      trend: [],
    };
  }

  const [
    current,
    previous,
    currentExpenseCategories,
    previousExpenseCategories,
    currentIncomeCategories,
    paymentMethods,
    trend,
  ] = await Promise.all([
    summaryTotals(spaceIds, range),
    summaryTotals(spaceIds, previousRange),
    categoryBreakdown(spaceIds, range, "expense"),
    categoryBreakdown(spaceIds, previousRange, "expense"),
    categoryBreakdown(spaceIds, range, "income"),
    paymentMethodBreakdown(spaceIds, range),
    trendPoints(spaceIds, range, granularity),
  ]);

  return {
    current,
    previous,
    currentExpenseCategories,
    previousExpenseCategories,
    currentIncomeCategories,
    paymentMethods,
    trend,
  };
}

// ─── Recurring Transactions ───────────────────────────────────────────────────

export async function getRecurringTransactions(
  spaceIds: string[],
  minCount: number = 2,
  limit: number = 20
): Promise<RecurringGroup[]> {
  if (spaceIds.length === 0) return [];

  const normalizedNote = sql<string>`lower(btrim(${transactions.note}))`;
  const totalSpent = sql<number>`sum(${transactions.amount})::float8`;

  const rows = await db
    .select({
      category: transactions.category,
      note: sql<string>`min(${transactions.note})`,
      normalizedNote,
      count: count(),
      totalSpent,
      amount: sql<number>`round(avg(${transactions.amount})::numeric, 2)::float8`,
      lastDate: sql<Date>`max(${transactions.date})`,
    })
    .from(transactions)
    .where(
      and(
        spaceFilter(spaceIds),
        eq(transactions.type, "expense"),
        ne(transactions.source, "dues")
      )
    )
    .groupBy(transactions.category, normalizedNote)
    .having(sql`count(*) >= ${minCount}`)
    .orderBy(desc(totalSpent))
    .limit(limit);

  return rows.map((row) => ({
    key: `${row.category}|${row.normalizedNote ?? ""}`,
    category: row.category,
    note: row.note ?? "",
    amount: row.amount,
    count: row.count,
    totalSpent: row.totalSpent,
    lastDate: row.lastDate,
  }));
}
