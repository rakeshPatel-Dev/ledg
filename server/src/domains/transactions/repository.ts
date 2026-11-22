import {
  and,
  count,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  lte,
  ne,
  or,
  type SQL,
} from "drizzle-orm";

import { db, type DatabaseExecutor } from "../../db/client.js";
import { transactions } from "../../db/schema.js";
import type {
  PaymentMethod,
  TransactionSource,
  TransactionType,
} from "../../shared/index.js";

export interface TransactionCreatedBy {
  userId: string;
  name: string;
  email: string;
  username: string | null;
}

export interface TransactionRecord {
  id: string;
  spaceId: string;
  category: string;
  type: TransactionType;
  amount: number;
  note: string;
  date: Date;
  paymentMethod: PaymentMethod | null;
  source: TransactionSource;
  dueId: string | null;
  createdBy: TransactionCreatedBy;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateTransactionInput {
  spaceId: string;
  category: string;
  type: TransactionType;
  amount: number;
  note?: string;
  date: Date | string;
  paymentMethod?: PaymentMethod | null;
  source?: TransactionSource;
  dueId?: string | null;
  createdBy: {
    userId: string;
    name: string;
    email: string;
    username?: string | null;
  };
}

export interface TransactionUpdate {
  category?: string;
  type?: TransactionType;
  amount?: number;
  note?: string;
  date?: Date | string;
  paymentMethod?: PaymentMethod | null;
  source?: TransactionSource;
  dueId?: string | null;
}

export interface TransactionQuery {
  spaceId: string;
  category?: string;
  type?: string;
  dateFrom?: Date;
  dateTo?: Date;
  keyword?: string;
  page?: number;
  pageSize?: number;
}

type TransactionRow = typeof transactions.$inferSelect;

function toDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

/** Escapes LIKE wildcards so a keyword is matched literally. */
function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

function toRecord(row: TransactionRow): TransactionRecord {
  return {
    id: row.id,
    spaceId: row.spaceId,
    category: row.category,
    type: row.type as TransactionType,
    amount: row.amount,
    note: row.note,
    date: row.date,
    paymentMethod: row.paymentMethod as PaymentMethod | null,
    source: row.source as TransactionSource,
    dueId: row.dueId,
    createdBy: {
      userId: row.createdByUserId,
      name: row.createdByName,
      email: row.createdByEmail,
      username: row.createdByUsername,
    },
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toRow(input: CreateTransactionInput) {
  return {
    spaceId: input.spaceId,
    category: input.category,
    type: input.type,
    amount: input.amount,
    note: input.note ?? "",
    date: toDate(input.date),
    paymentMethod: input.paymentMethod ?? null,
    source: input.source ?? "manual",
    dueId: input.dueId ?? null,
    createdByUserId: input.createdBy.userId,
    createdByName: input.createdBy.name,
    createdByEmail: input.createdBy.email.toLowerCase(),
    createdByUsername: input.createdBy.username ?? null,
  };
}

function toUpdateRow(data: TransactionUpdate) {
  return {
    ...(data.category !== undefined ? { category: data.category } : {}),
    ...(data.type !== undefined ? { type: data.type } : {}),
    ...(data.amount !== undefined ? { amount: data.amount } : {}),
    ...(data.note !== undefined ? { note: data.note } : {}),
    ...(data.date !== undefined ? { date: toDate(data.date) } : {}),
    ...(data.paymentMethod !== undefined ? { paymentMethod: data.paymentMethod } : {}),
    ...(data.source !== undefined ? { source: data.source } : {}),
    ...(data.dueId !== undefined ? { dueId: data.dueId } : {}),
    updatedAt: new Date(),
  };
}

export async function createTransaction(
  input: CreateTransactionInput,
  executor: DatabaseExecutor = db
): Promise<TransactionRecord> {
  const [row] = await executor.insert(transactions).values(toRow(input)).returning();
  return toRecord(row);
}

/**
 * Insert many transactions in chunks. A failing chunk falls back to per-row
 * inserts so valid rows still land, matching the old unordered `insertMany`
 * behavior; the caller reports the shortfall. The inserted ids are returned so
 * an import can be undone.
 */
export async function createManyTransactions(
  inputs: CreateTransactionInput[]
): Promise<{ inserted: number; ids: string[] }> {
  if (inputs.length === 0) return { inserted: 0, ids: [] };

  const CHUNK_SIZE = 500;
  let inserted = 0;
  const ids: string[] = [];

  for (let i = 0; i < inputs.length; i += CHUNK_SIZE) {
    const chunk = inputs.slice(i, i + CHUNK_SIZE);
    try {
      const rows = await db
        .insert(transactions)
        .values(chunk.map(toRow))
        .returning({ id: transactions.id });
      inserted += rows.length;
      ids.push(...rows.map((row) => row.id));
    } catch {
      for (const input of chunk) {
        try {
          const [row] = await db
            .insert(transactions)
            .values(toRow(input))
            .returning({ id: transactions.id });
          inserted += 1;
          ids.push(row.id);
        } catch {
          // Validation/constraint failure on this row; the caller reports it.
        }
      }
    }
  }

  return { inserted, ids };
}

/** Transactions the user created that can be removed by an import undo. */
export async function findUserCreatedTransactionIds(
  ids: string[],
  userId: string
): Promise<Array<{ id: string; spaceId: string }>> {
  if (ids.length === 0) return [];

  return db
    .select({ id: transactions.id, spaceId: transactions.spaceId })
    .from(transactions)
    .where(
      and(
        inArray(transactions.id, ids),
        eq(transactions.createdByUserId, userId),
        ne(transactions.source, "dues")
      )
    );
}

/** Delete only transactions created by the user (undo path). */
export async function deleteUserCreatedTransactions(
  ids: string[],
  userId: string
): Promise<number> {
  if (ids.length === 0) return 0;

  const deleted = await db
    .delete(transactions)
    .where(
      and(
        inArray(transactions.id, ids),
        eq(transactions.createdByUserId, userId),
        ne(transactions.source, "dues")
      )
    )
    .returning({ id: transactions.id });

  return deleted.length;
}

/**
 * Minimal projection used to detect duplicates before an import. Scoped to a
 * date range so a large space is not loaded wholesale.
 */
export async function findTransactionsForDedupe(
  spaceIds: string[],
  from: Date,
  to: Date
): Promise<
  Array<{
    spaceId: string;
    type: string;
    amount: number;
    category: string;
    note: string;
    date: Date;
  }>
> {
  if (spaceIds.length === 0) return [];

  return db
    .select({
      spaceId: transactions.spaceId,
      type: transactions.type,
      amount: transactions.amount,
      category: transactions.category,
      note: transactions.note,
      date: transactions.date,
    })
    .from(transactions)
    .where(
      and(
        inArray(transactions.spaceId, spaceIds),
        gte(transactions.date, from),
        lte(transactions.date, to)
      )
    );
}

export async function findTransactions(
  query: TransactionQuery
): Promise<{ items: TransactionRecord[]; total: number }> {
  const {
    spaceId,
    category,
    type,
    dateFrom,
    dateTo,
    keyword,
    page = 1,
    pageSize = 20,
  } = query;

  const filters: SQL[] = [eq(transactions.spaceId, spaceId)];

  if (category) filters.push(eq(transactions.category, category));
  if (type) filters.push(eq(transactions.type, type));
  if (dateFrom) filters.push(gte(transactions.date, dateFrom));
  if (dateTo) filters.push(lte(transactions.date, dateTo));

  if (keyword) {
    const pattern = `%${escapeLike(keyword)}%`;
    const keywordFilter = or(
      ilike(transactions.note, pattern),
      ilike(transactions.category, pattern)
    );
    if (keywordFilter) filters.push(keywordFilter);
  }

  const where = and(...filters);

  const [totalRow, rows] = await Promise.all([
    db.select({ value: count() }).from(transactions).where(where),
    db
      .select()
      .from(transactions)
      .where(where)
      .orderBy(desc(transactions.date))
      .offset((page - 1) * pageSize)
      .limit(pageSize),
  ]);

  return { items: rows.map(toRecord), total: totalRow[0]?.value ?? 0 };
}

export async function findTransactionById(
  id: string,
  spaceId: string
): Promise<TransactionRecord | null> {
  const [row] = await db
    .select()
    .from(transactions)
    .where(and(eq(transactions.id, id), eq(transactions.spaceId, spaceId)))
    .limit(1);
  return row ? toRecord(row) : null;
}

export async function findTransactionInSpaces(
  id: string,
  spaceIds: string[]
): Promise<TransactionRecord | null> {
  if (spaceIds.length === 0) return null;

  const [row] = await db
    .select()
    .from(transactions)
    .where(and(eq(transactions.id, id), inArray(transactions.spaceId, spaceIds)))
    .limit(1);
  return row ? toRecord(row) : null;
}

/**
 * Fetch a known set of transactions in one query. Callers that need a specific
 * order (e.g. the opening due entry before its settlements) reorder the result.
 */
export async function findTransactionsByIds(ids: string[]): Promise<TransactionRecord[]> {
  if (ids.length === 0) return [];

  const rows = await db.select().from(transactions).where(inArray(transactions.id, ids));
  return rows.map(toRecord);
}

export async function updateTransaction(
  id: string,
  spaceId: string,
  data: TransactionUpdate
): Promise<TransactionRecord | null> {
  const [row] = await db
    .update(transactions)
    .set(toUpdateRow(data))
    .where(and(eq(transactions.id, id), eq(transactions.spaceId, spaceId)))
    .returning();
  return row ? toRecord(row) : null;
}

export async function moveTransaction(
  id: string,
  fromSpaceId: string,
  toSpaceId: string,
  data: TransactionUpdate
): Promise<TransactionRecord | null> {
  const [row] = await db
    .update(transactions)
    .set({ ...toUpdateRow(data), spaceId: toSpaceId })
    .where(and(eq(transactions.id, id), eq(transactions.spaceId, fromSpaceId)))
    .returning();
  return row ? toRecord(row) : null;
}

export async function deleteTransaction(
  id: string,
  spaceId: string,
  executor: DatabaseExecutor = db
): Promise<boolean> {
  const deleted = await executor
    .delete(transactions)
    .where(and(eq(transactions.id, id), eq(transactions.spaceId, spaceId)))
    .returning({ id: transactions.id });
  return deleted.length > 0;
}

export async function deleteTransactionsByIds(
  ids: string[],
  executor: DatabaseExecutor = db
): Promise<number> {
  if (ids.length === 0) return 0;

  const deleted = await executor
    .delete(transactions)
    .where(inArray(transactions.id, ids))
    .returning({ id: transactions.id });
  return deleted.length;
}

export interface AllTransactionsFilters {
  type?: string;
  keyword?: string;
}

export async function findAllTransactionsByOwner(
  ownerSpaceIds: string[],
  page = 1,
  pageSize = 20,
  filters: AllTransactionsFilters = {}
): Promise<{ items: TransactionRecord[]; total: number }> {
  if (ownerSpaceIds.length === 0) return { items: [], total: 0 };

  const conditions: SQL[] = [inArray(transactions.spaceId, ownerSpaceIds)];

  if (filters.type) conditions.push(eq(transactions.type, filters.type));

  if (filters.keyword) {
    const pattern = `%${escapeLike(filters.keyword)}%`;
    const keywordFilter = or(
      ilike(transactions.note, pattern),
      ilike(transactions.category, pattern)
    );
    if (keywordFilter) conditions.push(keywordFilter);
  }

  const where = and(...conditions);

  const [totalRow, rows] = await Promise.all([
    db.select({ value: count() }).from(transactions).where(where),
    db
      .select()
      .from(transactions)
      .where(where)
      .orderBy(desc(transactions.date), transactions.id)
      .offset((page - 1) * pageSize)
      .limit(pageSize),
  ]);

  return { items: rows.map(toRecord), total: totalRow[0]?.value ?? 0 };
}
