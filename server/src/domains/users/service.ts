import { logger } from "../../config/logger.js";
import {
  BadRequestError,
  ConflictError,
  ServiceUnavailableError,
} from "../../common/errors/index.js";
import {
  getSupabaseAdmin,
  updateSupabaseUserMetadata,
} from "../../lib/supabase-admin.js";
import { USERNAME_REGEX, RESERVED_USERNAMES } from "../../shared/index.js";
import { invalidateDashboardCache } from "../analytics/cache.js";
import {
  findUserById,
  prepareUserDeletion,
  recomputeSharedSpaces,
  updateUserProfile,
  usernameExists,
  writeUniqueUsername,
  type UpdateUserProfileInput,
} from "./repository.js";

/** Best-effort mirror of app-owned fields into Supabase auth metadata. */
async function syncAuthMetadata(
  userId: string,
  data: { name?: string; username?: string }
): Promise<void> {
  const metadata: Record<string, string> = {};
  if (data.name !== undefined) metadata.name = data.name;
  if (data.username !== undefined) metadata.username = data.username;
  if (Object.keys(metadata).length === 0) return;

  try {
    await updateSupabaseUserMetadata(userId, metadata);
  } catch (error) {
    // The Postgres profile is the source of truth. A failed metadata sync must
    // not fail the request; log it so the drift is visible.
    logger.warn({ error, userId }, "Failed to sync Supabase auth metadata");
  }
}

export async function getProfile(userId: string) {
  const user = await findUserById(userId);
  if (!user) throw new BadRequestError("User not found");

  let username = user.username;
  if (!username) {
    const emailPrefix = user.email.split("@")[0] || user.name || "user";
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
    monthStartDay: user.monthStartDay,
    joinedAt: user.createdAt,
  };
}

export async function getAuthProvider(userId: string): Promise<{ provider: string }> {
  const user = await findUserById(userId);
  if (!user) throw new BadRequestError("User not found");
  return { provider: user.provider ?? "unknown" };
}

export async function checkUsernameAvailable(
  userId: string | undefined,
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

  const taken = await usernameExists(normalized, userId);
  if (taken) {
    return { available: false, reason: "Username is already taken" };
  }

  return { available: true };
}

export async function updateUsername(
  userId: string,
  username: string
): Promise<{ username: string }> {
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
  await syncAuthMetadata(userId, { username: normalized });
  return { username: normalized };
}

export async function updateProfile(
  userId: string,
  data: { name?: string; username?: string; monthStartDay?: number }
): Promise<{ name: string; username: string | null; monthStartDay: number }> {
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

  if (data.monthStartDay !== undefined) {
    updates.monthStartDay = data.monthStartDay;
  }

  if (Object.keys(updates).length === 0) {
    throw new BadRequestError("No fields to update");
  }

  const updated = await updateUserProfile(userId, updates);
  if (!updated) throw new BadRequestError("User not found");

  await syncAuthMetadata(userId, {
    name: updates.name,
    username: updates.username,
  });

  // The cycle changes how "this month" is aggregated, so drop the cached
  // dashboard. A 60s TTL is the backstop if this miss.
  if (updates.monthStartDay !== undefined) {
    await invalidateDashboardCache([userId]);
  }

  return {
    name: updated.name,
    username: updated.username,
    monthStartDay: updated.monthStartDay,
  };
}

/**
 * Deletes the Supabase auth user. The `public.users` row follows through the
 * `on delete cascade` FK, which cascades owned spaces and memberships.
 */
export async function deleteAccount(userId: string): Promise<void> {
  const affectedSpaceIds = await prepareUserDeletion(userId);

  const { error } = await getSupabaseAdmin().auth.admin.deleteUser(userId);
  if (error) {
    logger.error({ error, userId }, "Failed to delete Supabase auth user");
    throw new ServiceUnavailableError(
      "Could not delete your account right now. Please try again."
    );
  }

  await recomputeSharedSpaces(affectedSpaceIds);
}
