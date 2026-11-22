import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { and, count, eq, type SQL } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";

import { BadRequestError, NotFoundError } from "../../common/errors/index.js";
import { closeDatabase, db } from "../../db/client.js";
import {
  debtSettlements,
  debts,
  notifications,
  spaceInvitations,
  spaceMembers,
  spaces,
  transactions,
  users,
} from "../../db/schema.js";
import { resetDatabase } from "../../test/db.js";
import * as notificationService from "../notifications/service.js";
import { deleteUserSpace } from "./service.js";

interface Fixture {
  ownerId: string;
  memberId: string;
  spaceId: string;
  transactionId: string;
  debtId: string;
  settlementId: string;
  invitationId: string;
  oldNotificationId: string;
}

async function createUser(email: string, name: string): Promise<string> {
  const id = randomUUID();
  await db.insert(users).values({ id, email, name });
  return id;
}

async function seed(shared: boolean): Promise<Fixture> {
  const ownerId = await createUser("owner@example.com", "Owner");
  const memberId = await createUser("member@example.com", "Member");

  const spaceId = randomUUID();
  await db.insert(spaces).values({
    id: spaceId,
    ownerId,
    name: "Household",
    type: shared ? "family" : "personal",
    isShared: shared,
  });

  await db.insert(spaceMembers).values([
    {
      spaceId,
      userId: ownerId,
      email: "owner@example.com",
      name: "Owner",
      role: "owner",
    },
    ...(shared
      ? [
          {
            spaceId,
            userId: memberId,
            email: "member@example.com",
            name: "Member",
            role: "member" as const,
          },
        ]
      : []),
  ]);

  const transactionId = randomUUID();
  await db.insert(transactions).values({
    id: transactionId,
    spaceId,
    category: "Food",
    type: "expense",
    amount: 500,
    note: "Dinner",
    date: new Date("2026-11-02T06:00:00.000Z"),
    paymentMethod: "cash",
    source: "manual",
    createdByUserId: ownerId,
    createdByName: "Owner",
    createdByEmail: "owner@example.com",
  });

  const debtId = randomUUID();
  await db.insert(debts).values({
    id: debtId,
    userId: ownerId,
    spaceId,
    direction: "lent",
    counterpartyName: "Sam",
    counterpartyPhone: "9800000000",
    principal: 500,
    date: new Date("2026-11-03T06:00:00.000Z"),
    note: "Dinner",
    transactionId,
    status: "partially_settled",
    settledAmount: 200,
  });

  const settlementId = randomUUID();
  await db.insert(debtSettlements).values({
    id: settlementId,
    debtId,
    userId: ownerId,
    spaceId,
    amount: 200,
    date: new Date("2026-11-05T06:00:00.000Z"),
    paymentMethod: "cash",
    note: "",
  });

  const invitationId = randomUUID();
  await db.insert(spaceInvitations).values({
    id: invitationId,
    spaceId,
    spaceName: "Household",
    inviterId: ownerId,
    inviterName: "Owner",
    inviterEmail: "owner@example.com",
    inviteeEmail: "invitee@example.com",
    role: "member",
    status: "pending",
    tokenHash: "hashed-token",
    expiresAt: new Date("2026-12-01T00:00:00.000Z"),
  });

  const oldNotificationId = randomUUID();
  await db.insert(notifications).values({
    id: oldNotificationId,
    userId: memberId,
    type: "transaction_added",
    title: "Transaction Added",
    message: "A transaction was added to Household",
    read: false,
    data: { spaceId, spaceName: "Household" },
  });

  return {
    ownerId,
    memberId,
    spaceId,
    transactionId,
    debtId,
    settlementId,
    invitationId,
    oldNotificationId,
  };
}

async function countRows(table: PgTable, where?: SQL): Promise<number> {
  const query = db.select({ value: count() }).from(table);
  const [row] = where ? await query.where(where) : await query;
  return row?.value ?? 0;
}

describe("deleteUserSpace", () => {
  beforeAll(async () => {
    await resetDatabase();
  });

  afterAll(async () => {
    await resetDatabase();
    await closeDatabase();
  });

  beforeEach(async () => {
    vi.restoreAllMocks();
    await resetDatabase();
  });

  it("rejects a mismatched confirm name and deletes nothing", async () => {
    const fixture = await seed(true);

    await expect(
      deleteUserSpace(fixture.ownerId, fixture.spaceId, "Wrong name")
    ).rejects.toBeInstanceOf(BadRequestError);

    const [space] = await db
      .select()
      .from(spaces)
      .where(eq(spaces.id, fixture.spaceId))
      .limit(1);
    expect(space).toBeDefined();
    expect(space.status).toBe("active");
    expect(await countRows(transactions, eq(transactions.spaceId, fixture.spaceId))).toBe(
      1
    );
    expect(await countRows(debts, eq(debts.spaceId, fixture.spaceId))).toBe(1);
    expect(
      await countRows(debtSettlements, eq(debtSettlements.spaceId, fixture.spaceId))
    ).toBe(1);
  });

  it("cascades transactions, dues, settlements and invitations for a shared space", async () => {
    const fixture = await seed(true);

    const result = await deleteUserSpace(fixture.ownerId, fixture.spaceId, " household ");

    expect(result).toMatchObject({
      id: fixture.spaceId,
      deletedTransactions: 1,
      deletedDebts: 1,
      deletedSettlements: 1,
      notifiedMembers: 1,
    });

    expect(await countRows(spaces, eq(spaces.id, fixture.spaceId))).toBe(0);
    expect(await countRows(transactions, eq(transactions.spaceId, fixture.spaceId))).toBe(
      0
    );
    expect(await countRows(debts, eq(debts.spaceId, fixture.spaceId))).toBe(0);
    expect(
      await countRows(debtSettlements, eq(debtSettlements.spaceId, fixture.spaceId))
    ).toBe(0);

    // Invitations are owned by the space and are removed with it.
    expect(
      await countRows(spaceInvitations, eq(spaceInvitations.id, fixture.invitationId))
    ).toBe(0);

    // The old space notification is removed, not left pointing at a dead space.
    expect(
      await countRows(notifications, eq(notifications.id, fixture.oldNotificationId))
    ).toBe(0);

    const memberNotifications = await db
      .select()
      .from(notifications)
      .where(eq(notifications.userId, fixture.memberId));
    expect(memberNotifications).toHaveLength(1);
    expect(memberNotifications[0].type).toBe("space_deleted");
    expect(memberNotifications[0].data.spaceId).toBe(fixture.spaceId);

    // The owner deleted the space; they do not need a "space deleted" message.
    expect(
      await countRows(
        notifications,
        and(
          eq(notifications.userId, fixture.ownerId),
          eq(notifications.type, "space_deleted")
        )
      )
    ).toBe(0);
  });

  it("returns 404 on a second delete", async () => {
    const fixture = await seed(true);

    await deleteUserSpace(fixture.ownerId, fixture.spaceId, "Household");

    await expect(
      deleteUserSpace(fixture.ownerId, fixture.spaceId, "Household")
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("cascades a personal space without notifying anyone", async () => {
    const fixture = await seed(false);

    const result = await deleteUserSpace(fixture.ownerId, fixture.spaceId, "Household");

    expect(result.notifiedMembers).toBe(0);
    expect(await countRows(spaces, eq(spaces.id, fixture.spaceId))).toBe(0);
    expect(await countRows(transactions, eq(transactions.spaceId, fixture.spaceId))).toBe(
      0
    );
    expect(await countRows(debts, eq(debts.spaceId, fixture.spaceId))).toBe(0);
    expect(
      await countRows(debtSettlements, eq(debtSettlements.spaceId, fixture.spaceId))
    ).toBe(0);
    expect(await countRows(notifications)).toBe(0);
  });

  it("still deletes the space when the notification write fails", async () => {
    const fixture = await seed(true);

    vi.spyOn(notificationService, "notifyMembers").mockRejectedValueOnce(
      new Error("notification write failed")
    );

    const result = await deleteUserSpace(fixture.ownerId, fixture.spaceId, "Household");

    expect(result.notifiedMembers).toBe(1);
    expect(await countRows(spaces, eq(spaces.id, fixture.spaceId))).toBe(0);
    expect(await countRows(transactions, eq(transactions.spaceId, fixture.spaceId))).toBe(
      0
    );
  });
});
