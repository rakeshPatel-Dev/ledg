import "../config/env.js";

import { eq } from "drizzle-orm";

import { closeDatabase, db } from "../db/client.js";
import {
  debtSettlements,
  debts,
  notificationPreferences,
  notifications,
  spaceMembers,
  spaces,
  transactions,
  users,
  type NewTransaction,
} from "../db/schema.js";

/**
 * Local development seed. Safe to run repeatedly: fixed ids use
 * `on conflict do nothing`, and transactions are only inserted when the space
 * is empty.
 *
 * This inserts `public.users` directly, so run it against a plain Postgres
 * (Docker or `supabase start`) without the auth.users FK, or create matching
 * auth users first. The app's sign-up flow is the seed for hosted Supabase.
 */

const USER_1 = "00000000-0000-4000-8000-000000000001";
const USER_2 = "00000000-0000-4000-8000-000000000002";
const SPACE_1 = "10000000-0000-4000-8000-000000000001";
const SPACE_2 = "10000000-0000-4000-8000-000000000002";
const DEBT_1 = "20000000-0000-4000-8000-000000000001";
const SETTLEMENT_1 = "30000000-0000-4000-8000-000000000001";
const NOTIFICATION_1 = "40000000-0000-4000-8000-000000000001";

const DAY_MS = 24 * 60 * 60 * 1000;

function daysAgo(days: number): Date {
  return new Date(Date.now() - days * DAY_MS);
}

const EXPENSE_CATEGORIES = [
  "Food",
  "Transport",
  "Rent",
  "Utilities",
  "Shopping",
  "Health",
  "Entertainment",
] as const;

const PAYMENT_METHODS = ["cash", "card", "wallet"] as const;

function buildTransactions(): NewTransaction[] {
  const rows: NewTransaction[] = [];

  for (let i = 0; i < 50; i += 1) {
    const isShared = i >= 40;
    const spaceId = isShared ? SPACE_2 : SPACE_1;
    const creator = i % 5 === 0 ? "user2" : "user1";
    const createdBy =
      creator === "user2"
        ? {
            createdByUserId: USER_2,
            createdByName: "Sita",
            createdByEmail: "sita@example.com",
            createdByUsername: "sita",
          }
        : {
            createdByUserId: USER_1,
            createdByName: "Aayush",
            createdByEmail: "aayush@example.com",
            createdByUsername: "aayush",
          };

    if (i % 12 === 0) {
      rows.push({
        spaceId,
        category: "Salary",
        type: "income",
        amount: 50000,
        note: `Monthly salary ${i / 12 + 1}`,
        date: daysAgo(i * 1.2),
        paymentMethod: "bank_transfer",
        source: "manual",
        ...createdBy,
      });
      continue;
    }

    const category = EXPENSE_CATEGORIES[i % EXPENSE_CATEGORIES.length];
    rows.push({
      spaceId,
      category,
      type: "expense",
      amount: 100 + ((i * 137) % 2900),
      note: `${category} #${i + 1}`,
      date: daysAgo(i * 1.2),
      paymentMethod: PAYMENT_METHODS[i % PAYMENT_METHODS.length],
      source: i % 7 === 0 ? "voice" : "manual",
      ...createdBy,
    });
  }

  return rows;
}

async function seed(): Promise<void> {
  await db
    .insert(users)
    .values([
      {
        id: USER_1,
        email: "aayush@example.com",
        name: "Aayush",
        fullName: "Aayush Sharma",
        username: "aayush",
        emailVerified: true,
        provider: "credential",
      },
      {
        id: USER_2,
        email: "sita@example.com",
        name: "Sita",
        fullName: "Sita Rai",
        username: "sita",
        emailVerified: true,
        provider: "credential",
      },
    ])
    .onConflictDoNothing();

  await db
    .insert(spaces)
    .values([
      {
        id: SPACE_1,
        ownerId: USER_1,
        name: "Personal",
        type: "personal",
        monthlyBudget: 50000,
        isShared: false,
      },
      {
        id: SPACE_2,
        ownerId: USER_1,
        name: "Flat 3B",
        type: "family",
        monthlyBudget: 80000,
        isShared: true,
      },
    ])
    .onConflictDoNothing();

  await db
    .insert(spaceMembers)
    .values([
      {
        spaceId: SPACE_1,
        userId: USER_1,
        email: "aayush@example.com",
        name: "Aayush",
        username: "aayush",
        role: "owner",
      },
      {
        spaceId: SPACE_2,
        userId: USER_1,
        email: "aayush@example.com",
        name: "Aayush",
        username: "aayush",
        role: "owner",
      },
      {
        spaceId: SPACE_2,
        userId: USER_2,
        email: "sita@example.com",
        name: "Sita",
        username: "sita",
        role: "member",
      },
    ])
    .onConflictDoNothing();

  const existing = await db
    .select({ id: transactions.id })
    .from(transactions)
    .where(eq(transactions.spaceId, SPACE_1))
    .limit(1);

  if (existing.length === 0) {
    await db.insert(transactions).values(buildTransactions());
  }

  await db
    .insert(debts)
    .values({
      id: DEBT_1,
      userId: USER_1,
      spaceId: SPACE_1,
      direction: "lent",
      counterpartyName: "Ramesh",
      counterpartyPhone: "+9779800000000",
      principal: 5000,
      date: daysAgo(20),
      dueDate: new Date(Date.now() + 10 * DAY_MS),
      note: "Lunch advance",
      status: "partially_settled",
      settledAmount: 1000,
    })
    .onConflictDoNothing();

  await db
    .insert(debtSettlements)
    .values({
      id: SETTLEMENT_1,
      debtId: DEBT_1,
      userId: USER_1,
      spaceId: SPACE_1,
      amount: 1000,
      date: daysAgo(5),
      paymentMethod: "cash",
      note: "Partial repayment",
    })
    .onConflictDoNothing();

  await db
    .insert(notifications)
    .values({
      id: NOTIFICATION_1,
      userId: USER_1,
      type: "transaction_added",
      title: "New transaction",
      message: "Aayush added Food in Personal",
      read: false,
      data: {
        spaceId: SPACE_1,
        spaceName: "Personal",
        actorId: USER_1,
        actorName: "Aayush",
        transactionType: "expense",
        amount: 250,
      },
    })
    .onConflictDoNothing();

  await db
    .insert(notificationPreferences)
    .values({ userId: USER_1 })
    .onConflictDoNothing();

  console.log("[seed-dev] Seed complete");
}

seed()
  .catch((error) => {
    console.error("[seed-dev] Failed", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDatabase();
  });
