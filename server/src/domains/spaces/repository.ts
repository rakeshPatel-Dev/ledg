import { and, asc, count, desc, eq, exists, inArray, ne, or, sql } from "drizzle-orm";

import { db } from "../../db/client.js";
import {
  debtSettlements,
  debts,
  notifications,
  spaceMembers,
  spaces,
  transactions,
} from "../../db/schema.js";
import type { SpaceRole, SpaceType } from "../../shared/index.js";

export interface SpaceMemberRecord {
  userId: string;
  email: string;
  name: string;
  username: string | null;
  role: SpaceRole;
  joinedAt: Date;
}

export interface SpaceRecord {
  id: string;
  ownerId: string;
  name: string;
  type: SpaceType;
  monthlyBudget: number | null;
  isShared: boolean;
  status: "active" | "deleting";
  deletingAt: Date | null;
  members: SpaceMemberRecord[];
  role?: SpaceRole;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateSpaceParams {
  name: string;
  type: string;
  monthlyBudget?: number | null;
}

export interface OwnerUserInfo {
  userId: string;
  email: string;
  name: string;
  username?: string | null;
}

type SpaceRow = typeof spaces.$inferSelect;
type MemberRow = typeof spaceMembers.$inferSelect;

function toMember(row: MemberRow): SpaceMemberRecord {
  return {
    userId: row.userId,
    email: row.email,
    name: row.name,
    username: row.username,
    role: row.role as SpaceRole,
    joinedAt: row.joinedAt,
  };
}

function toRecord(
  row: SpaceRow,
  members: SpaceMemberRecord[],
  role?: SpaceRole
): SpaceRecord {
  return {
    id: row.id,
    ownerId: row.ownerId,
    name: row.name,
    type: row.type as SpaceType,
    monthlyBudget: row.monthlyBudget,
    isShared: row.isShared,
    status: row.status as "active" | "deleting",
    deletingAt: row.deletingAt,
    members,
    ...(role ? { role } : {}),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

async function loadMembers(
  spaceIds: string[]
): Promise<Map<string, SpaceMemberRecord[]>> {
  const grouped = new Map<string, SpaceMemberRecord[]>();
  if (spaceIds.length === 0) return grouped;

  const rows = await db
    .select()
    .from(spaceMembers)
    .where(inArray(spaceMembers.spaceId, spaceIds))
    .orderBy(asc(spaceMembers.joinedAt), asc(spaceMembers.userId));

  for (const row of rows) {
    const list = grouped.get(row.spaceId) ?? [];
    list.push(toMember(row));
    grouped.set(row.spaceId, list);
  }

  return grouped;
}

async function toRecords(
  rows: SpaceRow[],
  roleFor?: (row: SpaceRow) => SpaceRole | undefined
): Promise<SpaceRecord[]> {
  const members = await loadMembers(rows.map((row) => row.id));
  return rows.map((row) => toRecord(row, members.get(row.id) ?? [], roleFor?.(row)));
}

export async function createSpace(
  owner: OwnerUserInfo,
  data: CreateSpaceParams
): Promise<SpaceRecord> {
  const spaceId = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(spaces)
      .values({
        ownerId: owner.userId,
        name: data.name,
        type: data.type,
        monthlyBudget: data.monthlyBudget ?? null,
        isShared: false,
        status: "active",
      })
      .returning({ id: spaces.id });

    await tx.insert(spaceMembers).values({
      spaceId: row.id,
      userId: owner.userId,
      email: owner.email.toLowerCase(),
      name: owner.name,
      username: owner.username ?? null,
      role: "owner",
    });

    return row.id;
  });

  const space = await findSpaceById(spaceId, owner.userId);
  if (!space) throw new Error("Failed to load the created space");
  return space;
}

export async function findSpacesForUser(userId: string): Promise<SpaceRecord[]> {
  const membership = db
    .select({ one: sql`1` })
    .from(spaceMembers)
    .where(and(eq(spaceMembers.spaceId, spaces.id), eq(spaceMembers.userId, userId)));

  const rows = await db
    .select()
    .from(spaces)
    .where(
      and(
        ne(spaces.status, "deleting"),
        or(eq(spaces.ownerId, userId), exists(membership))
      )
    )
    .orderBy(desc(spaces.createdAt));

  return toRecords(rows, (row) => (row.ownerId === userId ? "owner" : "member"));
}

/**
 * Ids only — used by analytics, which needs to scope a query but not the
 * full space documents (members, settings, etc.).
 */
export async function findSpaceIdsForUser(userId: string): Promise<string[]> {
  const membership = db
    .select({ one: sql`1` })
    .from(spaceMembers)
    .where(and(eq(spaceMembers.spaceId, spaces.id), eq(spaceMembers.userId, userId)));

  const rows = await db
    .select({ id: spaces.id })
    .from(spaces)
    .where(
      and(
        ne(spaces.status, "deleting"),
        or(eq(spaces.ownerId, userId), exists(membership))
      )
    );

  return rows.map((row) => row.id);
}

/** Member ids of a space, used to invalidate each member's dashboard cache. */
export async function findMemberUserIds(spaceId: string): Promise<string[]> {
  const rows = await db
    .select({ userId: spaceMembers.userId })
    .from(spaceMembers)
    .where(eq(spaceMembers.spaceId, spaceId));

  return rows.map((row) => row.userId);
}

export async function findSpacesByOwner(ownerId: string): Promise<SpaceRecord[]> {
  const rows = await db
    .select()
    .from(spaces)
    .where(and(eq(spaces.ownerId, ownerId), ne(spaces.status, "deleting")))
    .orderBy(desc(spaces.createdAt));

  return toRecords(rows, () => "owner");
}

export async function findSpaceById(
  id: string,
  ownerId?: string
): Promise<SpaceRecord | null> {
  const filters = [eq(spaces.id, id), ne(spaces.status, "deleting")];
  if (ownerId) filters.push(eq(spaces.ownerId, ownerId));

  const [row] = await db
    .select()
    .from(spaces)
    .where(and(...filters))
    .limit(1);
  if (!row) return null;

  const members = await loadMembers([row.id]);
  const role: SpaceRole | undefined = ownerId
    ? row.ownerId === ownerId
      ? "owner"
      : "member"
    : undefined;

  return toRecord(row, members.get(row.id) ?? [], role);
}

/** Resolves a space and the caller's role in one round trip plus members. */
export async function findSpaceForUser(
  spaceId: string,
  userId: string
): Promise<{ space: SpaceRecord; role: SpaceRole } | null> {
  const membership = db
    .select({ one: sql`1` })
    .from(spaceMembers)
    .where(and(eq(spaceMembers.spaceId, spaces.id), eq(spaceMembers.userId, userId)));

  const [row] = await db
    .select()
    .from(spaces)
    .where(
      and(
        eq(spaces.id, spaceId),
        ne(spaces.status, "deleting"),
        or(eq(spaces.ownerId, userId), exists(membership))
      )
    )
    .limit(1);

  if (!row) return null;

  const members = await loadMembers([row.id]);
  const role: SpaceRole = row.ownerId === userId ? "owner" : "member";
  return { space: toRecord(row, members.get(row.id) ?? [], role), role };
}

export async function updateSpace(
  id: string,
  ownerId: string,
  data: { name?: string; type?: string; monthlyBudget?: number | null }
): Promise<SpaceRecord | null> {
  const [row] = await db
    .update(spaces)
    .set({ ...data, updatedAt: new Date() })
    .where(
      and(eq(spaces.id, id), eq(spaces.ownerId, ownerId), ne(spaces.status, "deleting"))
    )
    .returning();

  if (!row) return null;
  const members = await loadMembers([row.id]);
  return toRecord(row, members.get(row.id) ?? [], "owner");
}

export async function setSpaceDeletingLease(
  id: string,
  ownerId: string
): Promise<SpaceRecord | null> {
  const [row] = await db
    .update(spaces)
    .set({ status: "deleting", deletingAt: new Date(), updatedAt: new Date() })
    .where(and(eq(spaces.id, id), eq(spaces.ownerId, ownerId)))
    .returning();

  if (!row) return null;
  const members = await loadMembers([row.id]);
  return toRecord(row, members.get(row.id) ?? [], "owner");
}

export async function clearSpaceDeletingLease(
  id: string,
  ownerId: string
): Promise<SpaceRecord | null> {
  const [row] = await db
    .update(spaces)
    .set({ status: "active", deletingAt: null, updatedAt: new Date() })
    .where(
      and(eq(spaces.id, id), eq(spaces.ownerId, ownerId), eq(spaces.status, "deleting"))
    )
    .returning();

  if (!row) return null;
  const members = await loadMembers([row.id]);
  return toRecord(row, members.get(row.id) ?? [], "owner");
}

export async function deleteSpace(id: string, ownerId: string): Promise<boolean> {
  const deleted = await db
    .delete(spaces)
    .where(and(eq(spaces.id, id), eq(spaces.ownerId, ownerId)))
    .returning({ id: spaces.id });
  return deleted.length > 0;
}

export async function countUserSpaces(ownerId: string): Promise<number> {
  const [row] = await db
    .select({ value: count() })
    .from(spaces)
    .where(and(eq(spaces.ownerId, ownerId), ne(spaces.status, "deleting")));
  return row?.value ?? 0;
}

export async function ensureDefaultSpace(owner: OwnerUserInfo): Promise<SpaceRecord> {
  const [existing] = await db
    .select()
    .from(spaces)
    .where(
      and(
        eq(spaces.ownerId, owner.userId),
        eq(spaces.type, "personal"),
        ne(spaces.status, "deleting")
      )
    )
    .limit(1);

  if (existing) {
    const [member] = await db
      .select({ userId: spaceMembers.userId })
      .from(spaceMembers)
      .where(
        and(eq(spaceMembers.spaceId, existing.id), eq(spaceMembers.userId, owner.userId))
      )
      .limit(1);

    if (!member) {
      await db
        .insert(spaceMembers)
        .values({
          spaceId: existing.id,
          userId: owner.userId,
          email: owner.email.toLowerCase(),
          name: owner.name,
          username: owner.username ?? null,
          role: "owner",
          joinedAt: existing.createdAt,
        })
        .onConflictDoNothing();

      await db
        .update(spaces)
        .set({ isShared: false, updatedAt: new Date() })
        .where(eq(spaces.id, existing.id));
    }

    return (await findSpaceById(existing.id, owner.userId))!;
  }

  return createSpace(owner, {
    name: "Personal",
    type: "personal",
    monthlyBudget: null,
  });
}

export interface NewSpaceMember {
  userId: string;
  email: string;
  name: string;
  username?: string | null;
}

/**
 * Adds a member while holding a row lock on the space, so concurrent
 * invitation accepts cannot push the space past its member cap.
 */
export async function addMemberWithCap(
  spaceId: string,
  member: NewSpaceMember,
  maxMembers: number
): Promise<"added" | "already_member" | "full" | "missing"> {
  return db.transaction(async (tx) => {
    const [space] = await tx
      .select({ id: spaces.id })
      .from(spaces)
      .where(and(eq(spaces.id, spaceId), ne(spaces.status, "deleting")))
      .for("update")
      .limit(1);

    if (!space) return "missing";

    const [existing] = await tx
      .select({ userId: spaceMembers.userId })
      .from(spaceMembers)
      .where(
        and(eq(spaceMembers.spaceId, spaceId), eq(spaceMembers.userId, member.userId))
      )
      .limit(1);

    if (existing) return "already_member";

    const [memberCount] = await tx
      .select({ value: count() })
      .from(spaceMembers)
      .where(eq(spaceMembers.spaceId, spaceId));

    if ((memberCount?.value ?? 0) >= maxMembers) return "full";

    await tx
      .insert(spaceMembers)
      .values({
        spaceId,
        userId: member.userId,
        email: member.email.toLowerCase(),
        name: member.name,
        username: member.username ?? null,
        role: "member",
      })
      .onConflictDoNothing();

    await tx
      .update(spaces)
      .set({ isShared: true, updatedAt: new Date() })
      .where(eq(spaces.id, spaceId));

    return "added";
  });
}

export async function removeMember(
  spaceId: string,
  userId: string
): Promise<SpaceRecord | null> {
  await db.transaction(async (tx) => {
    await tx
      .delete(spaceMembers)
      .where(and(eq(spaceMembers.spaceId, spaceId), eq(spaceMembers.userId, userId)));

    await recomputeShared(tx, spaceId);
  });

  return findSpaceById(spaceId);
}

export async function transferOwnership(
  spaceId: string,
  currentOwnerId: string,
  newOwnerId: string
): Promise<SpaceRecord | null> {
  await db.transaction(async (tx) => {
    await tx
      .update(spaces)
      .set({ ownerId: newOwnerId, isShared: true, updatedAt: new Date() })
      .where(and(eq(spaces.id, spaceId), eq(spaces.ownerId, currentOwnerId)));

    await tx
      .update(spaceMembers)
      .set({ role: "member" })
      .where(
        and(eq(spaceMembers.spaceId, spaceId), eq(spaceMembers.userId, currentOwnerId))
      );

    await tx
      .update(spaceMembers)
      .set({ role: "owner" })
      .where(and(eq(spaceMembers.spaceId, spaceId), eq(spaceMembers.userId, newOwnerId)));
  });

  return findSpaceById(spaceId, newOwnerId);
}

async function recomputeShared(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  spaceId: string
): Promise<void> {
  await tx
    .update(spaces)
    .set({
      isShared: sql`exists (
        select 1 from ${spaceMembers}
        where ${spaceMembers.spaceId} = ${spaceId}
          and ${spaceMembers.role} = 'member'
      )`,
      updatedAt: new Date(),
    })
    .where(eq(spaces.id, spaceId));
}

export async function hasTransactions(spaceId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: transactions.id })
    .from(transactions)
    .where(eq(transactions.spaceId, spaceId))
    .limit(1);
  return Boolean(row);
}

export async function deleteTransactionsBySpace(spaceId: string): Promise<number> {
  const deleted = await db
    .delete(transactions)
    .where(eq(transactions.spaceId, spaceId))
    .returning({ id: transactions.id });
  return deleted.length;
}

/** Cascade dues before their space disappears. */
export async function deleteDuesBySpace(
  spaceId: string
): Promise<{ debts: number; settlements: number }> {
  return db.transaction(async (tx) => {
    const settlements = await tx
      .delete(debtSettlements)
      .where(eq(debtSettlements.spaceId, spaceId))
      .returning({ id: debtSettlements.id });

    const deletedDebts = await tx
      .delete(debts)
      .where(eq(debts.spaceId, spaceId))
      .returning({ id: debts.id });

    return { debts: deletedDebts.length, settlements: settlements.length };
  });
}

export async function deleteNotificationsBySpace(spaceId: string): Promise<number> {
  const deleted = await db
    .delete(notifications)
    .where(sql`${notifications.data}->>'spaceId' = ${spaceId}`)
    .returning({ id: notifications.id });
  return deleted.length;
}
