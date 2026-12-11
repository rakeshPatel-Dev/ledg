import { and, eq, ne, sql } from "drizzle-orm";

import { db } from "../../db/client.js";
import {
  spaceInvitations,
  spaceMembers,
  spaces,
  transactions,
  users,
} from "../../db/schema.js";
import { ConflictError } from "../../common/errors/index.js";
import { RESERVED_USERNAMES } from "../../shared/index.js";

export interface AuthIdentity {
  id: string;
  name?: string | null;
  username?: string | null;
  email?: string | null;
  image?: string | null;
  emailVerified?: boolean;
}

export interface UserRecord {
  id: string;
  email: string;
  name: string;
  fullName: string | null;
  username: string | null;
  image: string | null;
  emailVerified: boolean;
  provider: string | null;
  monthStartDay: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface UpdateUserProfileInput {
  name?: string;
  fullName?: string;
  username?: string;
  monthStartDay?: number;
}

const USERNAME_ALLOC_ATTEMPTS = 5;

function toRecord(row: typeof users.$inferSelect): UserRecord {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    fullName: row.fullName,
    username: row.username,
    image: row.image,
    emailVerified: row.emailVerified,
    provider: row.provider,
    monthStartDay: row.monthStartDay,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** Derives a safe base username from an email prefix or name. */
function deriveBase(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, "")
    .slice(0, 24)
    .padEnd(3, "0");
}

export async function findUserById(id: string): Promise<UserRecord | null> {
  const [row] = await db.select().from(users).where(eq(users.id, id)).limit(1);
  return row ? toRecord(row) : null;
}

export async function findUserByEmail(email: string): Promise<UserRecord | null> {
  const [row] = await db
    .select()
    .from(users)
    .where(eq(users.email, email.trim().toLowerCase()))
    .limit(1);
  return row ? toRecord(row) : null;
}

export async function findUserByUsername(username: string): Promise<UserRecord | null> {
  const [row] = await db
    .select()
    .from(users)
    .where(eq(users.username, username.trim().toLowerCase()))
    .limit(1);
  return row ? toRecord(row) : null;
}

export async function usernameExists(
  username: string,
  excludeUserId?: string
): Promise<boolean> {
  const normalized = username.trim().toLowerCase();
  const filters = [eq(users.username, normalized)];
  if (excludeUserId) filters.push(ne(users.id, excludeUserId));

  const [row] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(...filters))
    .limit(1);
  return Boolean(row);
}

/** Generates a unique username, appending digits on collision. */
export async function generateUsername(emailOrName: string): Promise<string> {
  const base = deriveBase(emailOrName);
  const safe = RESERVED_USERNAMES.has(base) ? `${base}_user` : base;

  if (!(await usernameExists(safe))) return safe;

  for (let i = 0; i < 10; i++) {
    const suffix = Math.floor(100 + Math.random() * 900);
    const candidate = `${safe.slice(0, 24)}_${suffix}`;
    if (!(await usernameExists(candidate))) return candidate;
  }

  return `${safe.slice(0, 18)}_${Date.now().toString().slice(-6)}`;
}

/**
 * Duplicate-key errors from the unique username index. Existence checks in
 * generateUsername are not atomic, so concurrent writers can race; callers
 * must retry allocation when the write reports a collision.
 */
export function isUsernameDuplicateKeyError(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const e = err as {
    code?: string;
    constraint_name?: string;
    constraint?: string;
    message?: string;
  };
  if (e.code !== "23505") return false;
  const constraint = e.constraint_name ?? e.constraint ?? "";
  return constraint.includes("username") || (e.message ?? "").includes("username");
}

/**
 * Writes a generated username, regenerating candidates on duplicate-key
 * races until one is reserved by the write itself.
 */
export async function writeUniqueUsername(
  userId: string,
  source: string
): Promise<string> {
  let lastError: unknown;
  for (let attempt = 0; attempt < USERNAME_ALLOC_ATTEMPTS; attempt++) {
    const candidate = await generateUsername(source);
    try {
      await db
        .update(users)
        .set({ username: candidate, updatedAt: new Date() })
        .where(eq(users.id, userId));
      return candidate;
    } catch (err) {
      lastError = err;
      if (!isUsernameDuplicateKeyError(err)) throw err;
    }
  }
  throw lastError ?? new Error("Failed to allocate a unique username");
}

/**
 * Creates or refreshes the profile for an authenticated user. On Supabase the
 * `handle_new_user` trigger already inserts the row, so this is normally an
 * update. It also acts as the fallback when the trigger is unavailable (for
 * example on a plain local Postgres used for tests).
 */
export async function upsertUserFromAuth(authUser: AuthIdentity): Promise<string> {
  const email = (authUser.email ?? "").trim().toLowerCase();
  const name = authUser.name ?? "";
  const emailPrefix = email.split("@")[0] || name || "user";

  const existing = await findUserById(authUser.id);

  if (existing) {
    // Never blank app-owned fields just because the token omitted a claim.
    const updates: Partial<typeof users.$inferInsert> = { updatedAt: new Date() };
    if (email) updates.email = email;
    if (name) {
      updates.name = name;
      updates.fullName = name;
    }
    if (authUser.emailVerified !== undefined) {
      updates.emailVerified = authUser.emailVerified;
    }
    if (authUser.image) updates.image = authUser.image;

    await db.update(users).set(updates).where(eq(users.id, authUser.id));

    if (!existing.username) {
      await writeUniqueUsername(authUser.id, authUser.username ?? emailPrefix);
    }
    return authUser.id;
  }

  let lastError: unknown;
  for (let attempt = 0; attempt < USERNAME_ALLOC_ATTEMPTS; attempt++) {
    const username = authUser.username ?? (await generateUsername(emailPrefix));

    try {
      await db
        .insert(users)
        .values({
          id: authUser.id,
          email,
          name,
          fullName: name,
          username,
          image: authUser.image ?? null,
          emailVerified: authUser.emailVerified ?? false,
        })
        .onConflictDoNothing({ target: users.id });
      return authUser.id;
    } catch (err) {
      lastError = err;
      if (!authUser.username && isUsernameDuplicateKeyError(err)) continue;
      throw err;
    }
  }

  throw lastError ?? new Error("Failed to find or create user");
}

/**
 * Updates the profile row and fans the new identity out to the denormalized
 * snapshots (space members, invitations, transaction creators) in one
 * transaction.
 */
export async function updateUserProfile(
  id: string,
  data: UpdateUserProfileInput
): Promise<UserRecord | null> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(users)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(users.id, id))
      .returning();

    if (!row) return null;

    if (data.name !== undefined || data.username !== undefined) {
      const memberSet: Record<string, string> = {};
      if (data.name !== undefined) memberSet.name = data.name;
      if (data.username !== undefined) memberSet.username = data.username;

      await tx.update(spaceMembers).set(memberSet).where(eq(spaceMembers.userId, id));

      const inviterSet: Record<string, string> = {};
      if (data.name !== undefined) inviterSet.inviterName = data.name;
      if (data.username !== undefined) inviterSet.inviterUsername = data.username;

      await tx
        .update(spaceInvitations)
        .set(inviterSet)
        .where(
          and(eq(spaceInvitations.inviterId, id), eq(spaceInvitations.status, "pending"))
        );

      if (data.username !== undefined) {
        await tx
          .update(spaceInvitations)
          .set({ inviteeUsername: data.username })
          .where(
            and(
              eq(spaceInvitations.inviteeId, id),
              eq(spaceInvitations.status, "pending")
            )
          );
      }

      const transactionSet: Record<string, string> = {};
      if (data.name !== undefined) transactionSet.createdByName = data.name;
      if (data.username !== undefined) {
        transactionSet.createdByUsername = data.username;
      }

      await tx
        .update(transactions)
        .set(transactionSet)
        .where(eq(transactions.createdByUserId, id));
    }

    return toRecord(row);
  });
}

/**
 * Guard and snapshot before deleting the Supabase auth user. Deleting
 * `auth.users` cascades `public.users`, which in turn cascades owned spaces,
 * memberships, invitations, notifications, and preferences.
 *
 * Shared spaces owned by the user must be transferred or deleted first,
 * otherwise the cascade would take other members' data with it. Spaces the
 * user merely belongs to keep existing; their `is_shared` flag is recomputed
 * after the cascade.
 */
export async function prepareUserDeletion(id: string): Promise<string[]> {
  // Check actual membership rather than the denormalized `is_shared` flag: a
  // stale flag must never let an owner cascade-delete another member's data.
  const ownedShared = await db
    .select({ id: spaces.id })
    .from(spaces)
    .innerJoin(spaceMembers, eq(spaceMembers.spaceId, spaces.id))
    .where(and(eq(spaces.ownerId, id), eq(spaceMembers.role, "member")))
    .limit(1);

  if (ownedShared.length > 0) {
    throw new ConflictError(
      "Cannot delete account while you own shared spaces with other members. Please transfer ownership or delete those spaces first."
    );
  }

  const memberSpaces = await db
    .select({ spaceId: spaceMembers.spaceId })
    .from(spaceMembers)
    .where(eq(spaceMembers.userId, id));

  const ownedSpaces = await db
    .select({ id: spaces.id })
    .from(spaces)
    .where(eq(spaces.ownerId, id));

  const ownedSpaceIds = new Set(ownedSpaces.map((space) => space.id));
  return [
    ...new Set(
      memberSpaces
        .map((member) => member.spaceId)
        .filter((spaceId) => !ownedSpaceIds.has(spaceId))
    ),
  ];
}

/** Recomputes `is_shared` after a member's row was removed by the cascade. */
export async function recomputeSharedSpaces(spaceIds: string[]): Promise<void> {
  for (const spaceId of spaceIds) {
    await db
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
}
