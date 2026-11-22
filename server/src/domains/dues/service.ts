import {
  BadRequestError,
  ConflictError,
  NotFoundError,
} from "../../common/errors/index.js";
import { db } from "../../db/client.js";
import * as transactionRepository from "../transactions/repository.js";
import type { TransactionRecord } from "../transactions/repository.js";
import { getUserContext } from "../transactions/user-context.js";
import * as spaceRepository from "../spaces/repository.js";
import * as duesRepository from "./repository.js";
import type { DebtRecord, SettlementRecord } from "./repository.js";
import { invalidateDashboardCache } from "../analytics/cache.js";
import { logger } from "../../config/logger.js";
import type {
  Debt,
  DebtCreateInput,
  DebtSettlement,
  DebtSettlementInput,
  DebtStatus,
  DebtUpdateInput,
  DuesQuery,
  DuesSummary,
  PaginatedResult,
  Transaction,
} from "../../shared/index.js";

function toLinkedTransactionDto(record: TransactionRecord): Transaction {
  return {
    id: record.id,
    spaceId: record.spaceId,
    category: record.category,
    type: record.type,
    amount: record.amount,
    note: record.note,
    date: record.date.toISOString(),
    paymentMethod: record.paymentMethod,
    source: record.source,
    dueId: record.dueId,
    createdBy: record.createdBy,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

function toDebtDto(
  record: DebtRecord,
  settlements?: SettlementRecord[],
  linkedTransactions?: TransactionRecord[]
): Debt {
  return {
    id: record.id,
    userId: record.userId,
    spaceId: record.spaceId,
    direction: record.direction,
    counterparty: {
      name: record.counterparty.name,
      phone: record.counterparty.phone ?? undefined,
      linkedUserId: record.counterparty.linkedUserId,
    },
    principal: record.principal,
    date: record.date.toISOString(),
    dueDate: record.dueDate ? record.dueDate.toISOString() : null,
    note: record.note,
    transactionId: record.transactionId ?? undefined,
    status: record.status,
    settledAmount: record.settledAmount,
    settlements: settlements ? settlements.map(toSettlementDto) : undefined,
    linkedTransactions: linkedTransactions
      ? linkedTransactions.map(toLinkedTransactionDto)
      : undefined,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

function toSettlementDto(record: SettlementRecord): DebtSettlement {
  return {
    id: record.id,
    debtId: record.debtId,
    userId: record.userId,
    spaceId: record.spaceId,
    amount: record.amount,
    date: record.date.toISOString(),
    paymentMethod: record.paymentMethod,
    note: record.note,
    transactionId: record.transactionId ?? undefined,
    createdAt: record.createdAt.toISOString(),
  };
}

/**
 * Dues writes also create/delete ledger transactions, so cached dashboards
 * (recent activity and transaction counts) change for every member of the
 * affected space — not just the actor. P&L totals exclude dues, but the cache
 * still needs invalidating.
 */
async function invalidateDuesDashboards(userId: string, spaceId: string): Promise<void> {
  const memberIds = await spaceRepository.findMemberUserIds(spaceId);
  await invalidateDashboardCache([userId, ...memberIds]);
}

async function resolveUserSpace(userId: string, spaceId?: string): Promise<string> {
  if (spaceId) {
    const space = await spaceRepository.findSpaceById(spaceId, userId);
    if (!space) throw new NotFoundError("Space");
    return space.id;
  }

  const spaces = await spaceRepository.findSpacesByOwner(userId);
  if (spaces.length === 0) {
    throw new NotFoundError("No space found for user");
  }

  const personal = spaces.find((space) => space.type === "personal");
  return personal ? personal.id : spaces[0].id;
}

export async function createDue(userId: string, input: DebtCreateInput): Promise<Debt> {
  const spaceId = await resolveUserSpace(userId, input.spaceId);
  const user = await getUserContext(userId);

  const txnDate = new Date(input.date);
  const isLent = input.direction === "lent";

  // Auto-create linked ledger transaction
  const txnType = isLent ? "expense" : "income";
  const txnCategory = isLent ? "Due paid" : "Due received";
  const defaultNote = isLent
    ? `Lent to ${input.counterparty.name}`
    : `Borrowed from ${input.counterparty.name}`;

  const debt = await db.transaction(async (tx) => {
    const created = await duesRepository.createDebt(
      {
        userId,
        spaceId,
        direction: input.direction,
        counterparty: {
          name: input.counterparty.name.trim(),
          phone: input.counterparty.phone?.trim() || null,
          linkedUserId: input.counterparty.linkedUserId ?? null,
        },
        principal: input.principal,
        date: txnDate,
        dueDate: input.dueDate ? new Date(input.dueDate) : null,
        note: input.note?.trim() || "",
        transactionId: null,
        status: "open",
        settledAmount: 0,
      },
      tx
    );

    const transaction = await transactionRepository.createTransaction(
      {
        spaceId,
        type: txnType,
        category: txnCategory,
        amount: input.principal,
        date: txnDate,
        paymentMethod: input.paymentMethod ?? null,
        note: input.note?.trim() || defaultNote,
        source: "dues",
        dueId: created.id,
        createdBy: {
          userId: user.userId,
          name: user.name,
          email: user.email,
          username: user.username,
        },
      },
      tx
    );

    const linked = await duesRepository.updateDebt(
      created.id,
      userId,
      { transactionId: transaction.id },
      tx
    );
    return linked ?? created;
  });

  await invalidateDuesDashboards(userId, spaceId);

  return toDebtDto(debt);
}

export async function listDues(
  userId: string,
  query: DuesQuery
): Promise<PaginatedResult<Debt>> {
  const { items, total } = await duesRepository.findDebtsByUser(userId, {
    status: query.status,
    direction: query.direction,
    person: query.person,
    page: query.page,
    pageSize: query.pageSize,
  });

  const page = query.page ?? 1;
  const pageSize = query.pageSize ?? 20;

  return {
    items: items.map((debt) => toDebtDto(debt)),
    total,
    page,
    pageSize,
    totalPages: Math.ceil(total / pageSize) || 1,
  };
}

export async function getDue(userId: string, debtId: string): Promise<Debt> {
  const debt = await duesRepository.findDebtById(debtId, userId);
  if (!debt) {
    throw new NotFoundError("Due");
  }

  const settlements = await duesRepository.findSettlementsByDebt(debtId);
  const transactionIds = [
    debt.transactionId,
    ...settlements.map((settlement) => settlement.transactionId),
  ].filter((id): id is string => Boolean(id));

  const transactions = await transactionRepository.findTransactionsByIds(transactionIds);
  const byId = new Map(transactions.map((txn) => [txn.id, txn]));

  // Opening entry first, then settlements newest-first to match the timeline.
  const ordered = [
    debt.transactionId ? byId.get(debt.transactionId) : undefined,
    ...settlements.map((settlement) =>
      settlement.transactionId ? byId.get(settlement.transactionId) : undefined
    ),
  ].filter((txn): txn is TransactionRecord => Boolean(txn));

  return toDebtDto(debt, settlements, ordered);
}

export async function updateDue(
  userId: string,
  debtId: string,
  input: DebtUpdateInput
): Promise<Debt> {
  const debt = await duesRepository.findDebtById(debtId, userId);
  if (!debt) {
    throw new NotFoundError("Due");
  }

  if (Object.keys(input).length === 0) {
    throw new BadRequestError("No changes provided");
  }

  const update: duesRepository.UpdateDebtInput = {};

  if (input.counterparty) {
    update.counterparty = {
      name: input.counterparty.name.trim(),
      phone: input.counterparty.phone?.trim() || null,
      linkedUserId:
        input.counterparty.linkedUserId !== undefined
          ? input.counterparty.linkedUserId
          : debt.counterparty.linkedUserId,
    };
  }

  if (input.principal !== undefined) {
    const settled = debt.settledAmount;
    if (input.principal + 0.001 < settled) {
      throw new BadRequestError(
        `Principal cannot be less than Rs. ${settled} already settled. Undo settlements first.`
      );
    }
    update.principal = input.principal;
    update.status =
      settled >= input.principal ? "settled" : settled > 0 ? "partially_settled" : "open";
  }

  if (input.date !== undefined) update.date = new Date(input.date);
  if (input.dueDate !== undefined) {
    update.dueDate = input.dueDate ? new Date(input.dueDate) : null;
  }
  if (input.note !== undefined) update.note = input.note.trim();

  const updated = await db.transaction(async (tx) => {
    const next = await duesRepository.updateDebt(debtId, userId, update, tx);
    if (!next) return null;

    // The due is the source of truth for its opening ledger entry. Settlement
    // entries are not touched here; they are corrected by undoing a settlement.
    if (debt.transactionId) {
      const linked = await transactionRepository.findTransactionById(
        debt.transactionId,
        debt.spaceId
      );

      if (linked) {
        const name = next.counterparty.name;
        const defaultNote =
          next.direction === "lent" ? `Lent to ${name}` : `Borrowed from ${name}`;
        const nameChanged =
          Boolean(input.counterparty) &&
          input.counterparty!.name.trim() !== debt.counterparty.name;

        await transactionRepository.updateTransaction(linked.id, linked.spaceId, {
          amount: next.principal,
          date: next.date,
          ...(input.paymentMethod !== undefined
            ? { paymentMethod: input.paymentMethod }
            : {}),
          ...(input.note !== undefined || nameChanged
            ? { note: next.note || defaultNote }
            : {}),
        });
      } else {
        logger.warn(
          { debtId, transactionId: debt.transactionId },
          "Opening transaction missing while updating due"
        );
      }
    }

    return next;
  });

  if (!updated) {
    throw new NotFoundError("Due");
  }

  const settlements = await duesRepository.findSettlementsByDebt(debtId);
  await invalidateDuesDashboards(userId, updated.spaceId);

  return toDebtDto(updated, settlements);
}

export async function settleDue(
  userId: string,
  debtId: string,
  input: DebtSettlementInput
): Promise<{ settlement: DebtSettlement; debt: Debt }> {
  const debt = await duesRepository.findDebtById(debtId, userId);
  if (!debt) {
    throw new NotFoundError("Due");
  }

  if (debt.status === "settled") {
    throw new ConflictError("This due is already fully settled");
  }

  const remaining = Math.round((debt.principal - debt.settledAmount) * 100) / 100;
  if (input.amount > remaining + 0.001) {
    throw new BadRequestError(
      `Settlement amount (${input.amount}) exceeds remaining balance (${remaining})`
    );
  }

  const settleDate = new Date(input.date);
  const isLent = debt.direction === "lent";
  const user = await getUserContext(userId);

  // Auto-create linked ledger transaction:
  // When 'lent' is settled -> cash returns (income)
  // When 'borrowed' is settled -> cash leaves (expense)
  const txnType = isLent ? "income" : "expense";
  const txnCategory = isLent ? "Due received" : "Due paid";
  const defaultNote = isLent
    ? `Settlement from ${debt.counterparty.name}`
    : `Settlement to ${debt.counterparty.name}`;

  const result = await db.transaction(async (tx) => {
    const transaction = await transactionRepository.createTransaction(
      {
        spaceId: debt.spaceId,
        type: txnType,
        category: txnCategory,
        amount: input.amount,
        date: settleDate,
        paymentMethod: input.paymentMethod ?? null,
        note: input.note?.trim() || defaultNote,
        source: "dues",
        dueId: debt.id,
        createdBy: {
          userId: user.userId,
          name: user.name,
          email: user.email,
          username: user.username,
        },
      },
      tx
    );

    const settlement = await duesRepository.createSettlement(
      {
        debtId: debt.id,
        userId,
        spaceId: debt.spaceId,
        amount: input.amount,
        date: settleDate,
        paymentMethod: input.paymentMethod ?? null,
        note: input.note?.trim() || "",
        transactionId: transaction.id,
      },
      tx
    );

    const settlements = await duesRepository.findSettlementsByDebt(debt.id, tx);
    const roundedSettled =
      Math.round(settlements.reduce((sum, row) => sum + row.amount, 0) * 100) / 100;

    const newStatus: DebtStatus =
      roundedSettled >= debt.principal ? "settled" : "partially_settled";

    const updatedDebt = await duesRepository.updateDebt(
      debt.id,
      userId,
      { settledAmount: roundedSettled, status: newStatus },
      tx
    );

    return { settlement, settlements, debt: updatedDebt ?? debt };
  });

  await invalidateDuesDashboards(userId, debt.spaceId);

  return {
    settlement: toSettlementDto(result.settlement),
    debt: toDebtDto(result.debt, result.settlements),
  };
}

export async function undoSettlement(
  userId: string,
  debtId: string,
  settlementId: string
): Promise<Debt> {
  const debt = await duesRepository.findDebtById(debtId, userId);
  if (!debt) {
    throw new NotFoundError("Due");
  }

  const settlement = await duesRepository.findSettlementById(
    settlementId,
    debtId,
    userId
  );
  if (!settlement) {
    throw new NotFoundError("Settlement");
  }

  const result = await db.transaction(async (tx) => {
    if (settlement.transactionId) {
      await transactionRepository.deleteTransaction(
        settlement.transactionId,
        debt.spaceId,
        tx
      );
    }

    await duesRepository.deleteSettlement(settlementId, debtId, userId, tx);

    const remainingSettlements = await duesRepository.findSettlementsByDebt(debtId, tx);
    const roundedSettled =
      Math.round(remainingSettlements.reduce((sum, row) => sum + row.amount, 0) * 100) /
      100;

    let newStatus: DebtStatus = "open";
    if (roundedSettled >= debt.principal) {
      newStatus = "settled";
    } else if (roundedSettled > 0) {
      newStatus = "partially_settled";
    }

    const updatedDebt = await duesRepository.updateDebt(
      debtId,
      userId,
      { settledAmount: roundedSettled, status: newStatus },
      tx
    );

    return {
      debt: updatedDebt ?? debt,
      settlements: remainingSettlements,
    };
  });

  await invalidateDuesDashboards(userId, debt.spaceId);

  return toDebtDto(result.debt, result.settlements);
}

export async function deleteDue(
  userId: string,
  debtId: string
): Promise<{ id: string; deletedSettlements: number; deletedTransactions: number }> {
  const debt = await duesRepository.findDebtById(debtId, userId);
  if (!debt) {
    throw new NotFoundError("Due");
  }

  const settlements = await duesRepository.findSettlementsByDebt(debtId);
  const transactionIds = [
    ...new Set(
      [
        debt.transactionId,
        ...settlements.map((settlement) => settlement.transactionId),
      ].filter((id): id is string => Boolean(id))
    ),
  ];

  const result = await db.transaction(async (tx) => {
    // Ledger rows go first so the debt can be removed without leaving orphaned
    // transactions; settlements cascade with the debt.
    const deletedTransactions = await transactionRepository.deleteTransactionsByIds(
      transactionIds,
      tx
    );
    const deleted = await duesRepository.deleteDebt(debtId, userId, tx);
    return { deleted, deletedTransactions };
  });

  if (!result.deleted) {
    throw new NotFoundError("Due");
  }

  await invalidateDuesDashboards(userId, debt.spaceId);

  return {
    id: debtId,
    deletedSettlements: settlements.length,
    deletedTransactions: result.deletedTransactions,
  };
}

export async function getDuesSummary(userId: string): Promise<DuesSummary> {
  return duesRepository.getDuesSummary(userId);
}
