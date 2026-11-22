import mongoose from "mongoose";

import { connectDatabase } from "../../database/index.js";
import { logger } from "../../config/logger.js";
import { ConflictError, BadRequestError } from "../../common/errors/index.js";
import {
  findUserById,
  resolveUserIdFromAuth,
  updateUserEmail,
  updateUserProfile,
  usernameExists,
  writeUniqueUsername,
  type AuthUser,
  type UpdateUserProfileInput,
} from "./repository.js";
import { USERNAME_REGEX, RESERVED_USERNAMES, isUuid } from "../../shared/index.js";

/**
 * Temporary bridge for the better-auth `user` collection. Once Supabase Auth
 * lands (Phase 5) the auth store owns identity and this disappears.
 */
function authUserFilter(betterAuthId: string): Record<string, unknown> {
  return /^[0-9a-fA-F]{24}$/.test(betterAuthId)
    ? { _id: new mongoose.Types.ObjectId(betterAuthId) }
    : { _id: betterAuthId };
}

async function updateLegacyAuthUser(
  authUser: AuthUser,
  updates: Record<string, unknown>
): Promise<void> {
  // Supabase ids are UUIDs; there is no legacy collection to update.
  if (isUuid(authUser.id)) return;

  try {
    await connectDatabase();
    const db = mongoose.connection.getClient().db(process.env.MONGODB_DB_NAME);
    await db.collection("user").updateOne(authUserFilter(authUser.id), {
      $set: updates,
    });
  } catch (error) {
    logger.warn({ error }, "Failed to sync the legacy auth user record");
  }
}

export async function changeEmail(
  authUser: AuthUser,
  email: string
): Promise<{ email: string }> {
  await connectDatabase();

  const normalized = email.trim().toLowerCase();
  const userId = await resolveUserIdFromAuth(authUser);

  const authUsers = mongoose.connection
    .getClient()
    .db(process.env.MONGODB_DB_NAME)
    .collection("user");

  const existing = await authUsers.findOne({ email: normalized });
  if (existing) {
    const existingId = String(existing._id);
    if (existingId !== authUser.id) {
      throw new ConflictError("That email is already in use");
    }
    return { email: normalized };
  }

  await authUsers.updateOne(authUserFilter(authUser.id), {
    $set: { email: normalized, emailVerified: false },
  });
  await updateUserEmail(userId, normalized);

  return { email: normalized };
}

export async function changePassword(
  authUser: AuthUser,
  currentPassword: string,
  newPassword: string
): Promise<{ success: true }> {
  await connectDatabase();

  const db = mongoose.connection.getClient().db(process.env.MONGODB_DB_NAME);
  const accounts = db.collection("account");
  const sessions = db.collection("session");

  // Find the credential account for this user
  const account = await accounts.findOne({
    userId: new mongoose.Types.ObjectId(authUser.id),
    providerId: "credential",
  });

  if (!account || !account.password) {
    throw new BadRequestError("No password set for this account");
  }

  // Verify current password
  const { verifyPassword } = await import("better-auth/crypto");
  const valid = await verifyPassword({
    password: currentPassword,
    hash: account.password,
  });

  if (!valid) {
    throw new BadRequestError("Current password is incorrect");
  }

  // Hash new password and update
  const { hashPassword } = await import("better-auth/crypto");
  const newHash = await hashPassword(newPassword);

  await accounts.updateOne({ _id: account._id }, { $set: { password: newHash } });

  // Invalidate all sessions except current
  await sessions.deleteMany({
    userId: new mongoose.Types.ObjectId(authUser.id),
  });

  return { success: true };
}

export async function getAuthProvider(authUser: AuthUser): Promise<{ provider: string }> {
  await connectDatabase();

  const db = mongoose.connection.getClient().db(process.env.MONGODB_DB_NAME);
  const accounts = db.collection("account");

  const account = await accounts
    .findOne({ userId: new mongoose.Types.ObjectId(authUser.id) })
    .catch(() => null);

  return { provider: account?.providerId ?? "unknown" };
}

export async function getProfile(authUser: AuthUser) {
  const userId = await resolveUserIdFromAuth(authUser);
  const user = await findUserById(userId);

  if (!user) throw new BadRequestError("User not found");

  let username = user.username;
  if (!username) {
    const emailPrefix = user.email.split("@")[0] || user.name || authUser.name || "user";
    username = await writeUniqueUsername(user.id, emailPrefix);
  }

  return {
    name: user.name ?? "",
    fullName: user.fullName ?? "",
    username,
    email: user.email ?? "",
    image: user.image ?? null,
    emailVerified: user.emailVerified,
    provider: user.provider ?? "unknown",
    joinedAt: user.createdAt,
  };
}

export async function checkUsernameAvailable(
  authUser: AuthUser,
  username: string
): Promise<{ available: boolean; reason?: string }> {
  const normalized = username.trim().toLowerCase();

  if (!USERNAME_REGEX.test(normalized)) {
    return {
      available: false,
      reason: "Only letters, numbers, and underscores (3–30 chars)",
    };
  }
  if (RESERVED_USERNAMES.has(normalized)) {
    return { available: false, reason: "Username is reserved" };
  }

  const userId = await resolveUserIdFromAuth(authUser).catch(() => null);
  const taken = await usernameExists(normalized, userId ?? undefined);

  if (taken) {
    return { available: false, reason: "Username is already taken" };
  }

  return { available: true };
}

export async function updateUsername(
  authUser: AuthUser,
  username: string
): Promise<{ username: string }> {
  const userId = await resolveUserIdFromAuth(authUser);
  const normalized = username.trim().toLowerCase();

  if (!USERNAME_REGEX.test(normalized)) {
    throw new BadRequestError("Only letters, numbers, and underscores (3–30 chars)");
  }
  if (RESERVED_USERNAMES.has(normalized)) {
    throw new BadRequestError("Username is reserved");
  }

  if (await usernameExists(normalized, userId)) {
    throw new ConflictError("Username is already taken");
  }

  await updateUserProfile(userId, { username: normalized });
  await updateLegacyAuthUser(authUser, { username: normalized });

  return { username: normalized };
}

export async function updateProfile(
  authUser: AuthUser,
  data: { name?: string; username?: string }
): Promise<{ name: string; username: string | null }> {
  const userId = await resolveUserIdFromAuth(authUser);
  const updates: UpdateUserProfileInput = {};

  if (data.name !== undefined) {
    const trimmed = data.name.trim();
    if (!trimmed) throw new BadRequestError("Name cannot be empty");
    updates.name = trimmed;
    updates.fullName = trimmed;
  }

  if (data.username !== undefined) {
    const normalized = data.username.trim().toLowerCase();
    if (!USERNAME_REGEX.test(normalized)) {
      throw new BadRequestError("Only letters, numbers, and underscores (3–30 chars)");
    }
    if (RESERVED_USERNAMES.has(normalized)) {
      throw new BadRequestError("Username is reserved");
    }
    if (await usernameExists(normalized, userId)) {
      throw new ConflictError("Username is already taken");
    }
    updates.username = normalized;
  }

  if (Object.keys(updates).length === 0) {
    throw new BadRequestError("No fields to update");
  }

  const updated = await updateUserProfile(userId, updates);
  if (!updated) throw new BadRequestError("User not found");

  if (updates.name) {
    await updateLegacyAuthUser(authUser, { name: updates.name });
  }
  if (updates.username) {
    await updateLegacyAuthUser(authUser, { username: updates.username });
  }

  return {
    name: updated.name,
    username: updated.username,
  };
}
