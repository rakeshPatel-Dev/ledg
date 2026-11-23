import { and, count, desc, eq, ilike, type SQL } from "drizzle-orm";

import { db, type DatabaseExecutor } from "../../db/client.js";
import { debtSettlements, debts } from "../../db/schema.js";
import {
  getCounterpartyKey,
  type DebtDirection,
  type DebtStatus,
  type DuesSummary,
  type PaymentMethod,
  type PersonDuesSummary,
} from "../../shared/index.js";

export interface DebtCounterpartyRecord {
  name: string;
  phone: string | null;
  linkedUserId: string | null;
}

export interface DebtRecord {
  id: string;
  userId: string;
  spaceId: string;
  direction: DebtDirection;
  counterparty: DebtCounterpartyRecord;
  principal: number;
  date: Date;
  dueDate: Date | null;
  note: string;
  transactionId: string | null;
  status: DebtStatus;
  settledAmount: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface SettlementRecord {
  id: string;
  debtId: string;
  userId: string;
  spaceId: string;
  amount: number;
  date: Date;
  paymentMethod: PaymentMethod | null;
  note: string;
  transactionId: string | null;
  createdAt: Date;
}

export interface CreateDebtInput {
  userId: string;
  spaceId: string;
  direction: DebtDirection;
  counterparty: DebtCounterpartyRecord;
  principal: number;
  date: Date;
  dueDate?: Date | null;
  note?: string;
  transactionId?: string | null;
  status?: DebtStatus;
  settledAmount?: number;
}

export interface UpdateDebtInput {
  counterparty?: DebtCounterpartyRecord;
  principal?: number;
  date?: Date;
  dueDate?: Date | null;
  note?: string;
  transactionId?: string | null;
  status?: DebtStatus;
  settledAmount?: number;
}

export interface CreateSettlementInput {
  debtId: string;
  userId: string;
  spaceId: string;
  amount: number;
  date: Date;
  paymentMethod?: PaymentMethod | null;
  note?: string;
  transactionId?: string | null;
}

type DebtRow = typeof debts.$inferSelect;
type SettlementRow = typeof debtSettlements.$inferSelect;

function toDebtRecord(row: DebtRow): DebtRecord {
  return {
    id: row.id,
    userId: row.userId,
    spaceId: row.spaceId,
    direction: row.direction as DebtDirection,
    counterparty: {
      name: row.counterpartyName,
      phone: row.counterpartyPhone,
      linkedUserId: row.counterpartyLinkedUserId,
    },
    principal: row.principal,
    date: row.date,
    dueDate: row.dueDate,
    note: row.note,
    transactionId: row.transactionId,
    status: row.status as DebtStatus,
    settledAmount: row.settledAmount,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toSettlementRecord(row: SettlementRow): SettlementRecord {
  return {
    id: row.id,
    debtId: row.debtId,
    userId: row.userId,
    spaceId: row.spaceId,
    amount: row.amount,
    date: row.date,
    paymentMethod: row.paymentMethod as PaymentMethod | null,
    note: row.note,
    transactionId: row.transactionId,
    createdAt: row.createdAt,
  };
}

function toDebtRow(input: CreateDebtInput) {
  return {
    userId: input.userId,
    spaceId: input.spaceId,
    direction: input.direction,
    counterpartyName: input.counterparty.name,
    counterpartyPhone: input.counterparty.phone,
    counterpartyLinkedUserId: input.counterparty.linkedUserId,
    principal: input.principal,
    date: input.date,
    dueDate: input.dueDate ?? null,
    note: input.note ?? "",
    transactionId: input.transactionId ?? null,
    status: input.status ?? "open",
    settledAmount: input.settledAmount ?? 0,
  };
}

function toDebtUpdateRow(update: UpdateDebtInput) {
  return {
    ...(update.counterparty
      ? {
          counterpartyName: update.counterparty.name,
          counterpartyPhone: update.counterparty.phone,
          counterpartyLinkedUserId: update.counterparty.linkedUserId,
        }
      : {}),
    ...(update.principal !== undefined ? { principal: update.principal } : {}),
    ...(update.date !== undefined ? { date: update.date } : {}),
    ...(update.dueDate !== undefined ? { dueDate: update.dueDate } : {}),
    ...(update.note !== undefined ? { note: update.note } : {}),
    ...(update.transactionId !== undefined
      ? { transactionId: update.transactionId }
      : {}),
    ...(update.status !== undefined ? { status: update.status } : {}),
    ...(update.settledAmount !== undefined
      ? { settledAmount: update.settledAmount }
      : {}),
    updatedAt: new Date(),
  };
}

/** Escapes LIKE wildcards so a person search is matched literally. */
function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

export async function createDebt(
  input: CreateDebtInput,
  executor: DatabaseExecutor = db
): Promise<DebtRecord> {
  const [row] = await executor.insert(debts).values(toDebtRow(input)).returning();
  return toDebtRecord(row);
}

export async function findDebtById(
  debtId: string,
  userId: string
): Promise<DebtRecord | null> {
  const [row] = await db
    .select()
    .from(debts)
    .where(and(eq(debts.id, debtId), eq(debts.userId, userId)))
    .limit(1);
  return row ? toDebtRecord(row) : null;
}

export interface FindDebtsOptions {
  status?: DebtStatus | "all";
  direction?: DebtDirection;
  person?: string;
  page?: number;
  pageSize?: number;
}

export async function findDebtsByUser(
  userId: string,
  options: FindDebtsOptions = {}
): Promise<{ items: DebtRecord[]; total: number }> {
  const { status, direction, person, page = 1, pageSize = 20 } = options;

  const filters: SQL[] = [eq(debts.userId, userId)];
  if (status && status !== "all") filters.push(eq(debts.status, status));
  if (direction) filters.push(eq(debts.direction, direction));
  if (person) {
    filters.push(ilike(debts.counterpartyName, `%${escapeLike(person.trim())}%`));
  }

  const where = and(...filters);

  const [totalRow, rows] = await Promise.all([
    db.select({ value: count() }).from(debts).where(where),
    db
      .select()
      .from(debts)
      .where(where)
      .orderBy(desc(debts.date), desc(debts.id))
      .offset((page - 1) * pageSize)
      .limit(pageSize),
  ]);

  return { items: rows.map(toDebtRecord), total: totalRow[0]?.value ?? 0 };
}

export async function updateDebt(
  debtId: string,
  userId: string,
  update: UpdateDebtInput,
  executor: DatabaseExecutor = db
): Promise<DebtRecord | null> {
  const [row] = await executor
    .update(debts)
    .set(toDebtUpdateRow(update))
    .where(and(eq(debts.id, debtId), eq(debts.userId, userId)))
    .returning();
  return row ? toDebtRecord(row) : null;
}

export async function deleteDebt(
  debtId: string,
  userId: string,
  executor: DatabaseExecutor = db
): Promise<boolean> {
  const deleted = await executor
    .delete(debts)
    .where(and(eq(debts.id, debtId), eq(debts.userId, userId)))
    .returning({ id: debts.id });
  return deleted.length > 0;
}

export async function createSettlement(
  input: CreateSettlementInput,
  executor: DatabaseExecutor = db
): Promise<SettlementRecord> {
  const [row] = await executor
    .insert(debtSettlements)
    .values({
      debtId: input.debtId,
      userId: input.userId,
      spaceId: input.spaceId,
      amount: input.amount,
      date: input.date,
      paymentMethod: input.paymentMethod ?? null,
      note: input.note ?? "",
      transactionId: input.transactionId ?? null,
    })
    .returning();
  return toSettlementRecord(row);
}

export async function findSettlementsByDebt(
  debtId: string,
  executor: DatabaseExecutor = db
): Promise<SettlementRecord[]> {
  const rows = await executor
    .select()
    .from(debtSettlements)
    .where(eq(debtSettlements.debtId, debtId))
    .orderBy(desc(debtSettlements.date), desc(debtSettlements.id));
  return rows.map(toSettlementRecord);
}

export async function findSettlementById(
  settlementId: string,
  debtId: string,
  userId: string
): Promise<SettlementRecord | null> {
  const [row] = await db
    .select()
    .from(debtSettlements)
    .where(
      and(
        eq(debtSettlements.id, settlementId),
        eq(debtSettlements.debtId, debtId),
        eq(debtSettlements.userId, userId)
      )
    )
    .limit(1);
  return row ? toSettlementRecord(row) : null;
}

export async function updateSettlementTransaction(
  settlementId: string,
  transactionId: string,
  executor: DatabaseExecutor = db
): Promise<void> {
  await executor
    .update(debtSettlements)
    .set({ transactionId })
    .where(eq(debtSettlements.id, settlementId));
}

export async function deleteSettlement(
  settlementId: string,
  debtId: string,
  userId: string,
  executor: DatabaseExecutor = db
): Promise<boolean> {
  const deleted = await executor
    .delete(debtSettlements)
    .where(
      and(
        eq(debtSettlements.id, settlementId),
        eq(debtSettlements.debtId, debtId),
        eq(debtSettlements.userId, userId)
      )
    )
    .returning({ id: debtSettlements.id });
  return deleted.length > 0;
}

export async function deleteSettlementsByDebt(
  debtId: string,
  executor: DatabaseExecutor = db
): Promise<number> {
  const deleted = await executor
    .delete(debtSettlements)
    .where(eq(debtSettlements.debtId, debtId))
    .returning({ id: debtSettlements.id });
  return deleted.length;
}

export async function getDuesSummary(userId: string): Promise<DuesSummary> {
  const now = new Date();

  // Newest first so the most recent spelling of a person's name/phone wins.
  // `created_at` preserves creation order when two dues share a date; the UUID
  // is only a deterministic tiebreaker.
  const rows = await db
    .select()
    .from(debts)
    .where(eq(debts.userId, userId))
    .orderBy(desc(debts.date), desc(debts.createdAt), desc(debts.id));

  let owedToMe = 0;
  let iOwe = 0;
  let overdueCount = 0;
  let activeCount = 0;

  const personMap = new Map<
    string,
    {
      key: string;
      name: string;
      phone?: string;
      linkedUserId?: string | null;
      owedToMe: number;
      iOwe: number;
      activeCount: number;
    }
  >();

  for (const debt of rows) {
    const isUnsettled = debt.status !== "settled";
    const remaining = Math.max(0, debt.principal - debt.settledAmount);
    const personName = debt.counterpartyName.trim().replace(/\s+/g, " ");
    const personKey = getCounterpartyKey({
      name: personName,
      phone: debt.counterpartyPhone ?? undefined,
      linkedUserId: debt.counterpartyLinkedUserId,
    });

    let personEntry = personMap.get(personKey);
    if (!personEntry) {
      personEntry = {
        key: personKey,
        name: personName,
        phone: debt.counterpartyPhone ?? undefined,
        linkedUserId: debt.counterpartyLinkedUserId,
        owedToMe: 0,
        iOwe: 0,
        activeCount: 0,
      };
      personMap.set(personKey, personEntry);
    }
    if (debt.counterpartyPhone && !personEntry.phone) {
      personEntry.phone = debt.counterpartyPhone;
    }
    if (debt.counterpartyLinkedUserId && !personEntry.linkedUserId) {
      personEntry.linkedUserId = debt.counterpartyLinkedUserId;
    }

    if (isUnsettled) {
      activeCount += 1;
      personEntry.activeCount += 1;

      if (debt.dueDate && debt.dueDate < now) {
        overdueCount += 1;
      }

      if (debt.direction === "lent") {
        owedToMe += remaining;
        personEntry.owedToMe += remaining;
      } else {
        iOwe += remaining;
        personEntry.iOwe += remaining;
      }
    }
  }

  const byPerson: PersonDuesSummary[] = Array.from(personMap.values())
    .map((p) => ({
      key: p.key,
      name: p.name,
      phone: p.phone,
      linkedUserId: p.linkedUserId,
      owedToMe: Math.round(p.owedToMe * 100) / 100,
      iOwe: Math.round(p.iOwe * 100) / 100,
      net: Math.round((p.owedToMe - p.iOwe) * 100) / 100,
      activeCount: p.activeCount,
    }))
    .sort((a, b) => Math.abs(b.net) - Math.abs(a.net) || b.activeCount - a.activeCount);

  return {
    owedToMe: Math.round(owedToMe * 100) / 100,
    iOwe: Math.round(iOwe * 100) / 100,
    net: Math.round((owedToMe - iOwe) * 100) / 100,
    overdueCount,
    activeCount,
    byPerson,
  };
}
