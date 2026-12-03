import { RESERVED_USERNAMES, USERNAME_REGEX } from "../../shared/index.js";
import { ensureDefaultSpace } from "../spaces/repository.js";
import {
  findUserById,
  isUsernameDuplicateKeyError,
  updateUserProfile,
  upsertUserFromAuth,
  usernameExists,
  writeUniqueUsername,
  type AuthIdentity,
} from "./repository.js";

export interface AuthenticatedUser {
  id: string;
  /** Same UUID as `id`; kept for client compatibility. */
  userId: string;
  name: string;
  username: string | null;
  email: string;
  image: string | null;
  emailVerified: boolean;
}

/**
 * Idempotent first-request bootstrap. The Supabase trigger creates the profile
 * row; this fills the app-owned username and the default personal space. It
 * runs only while the username is missing, so deleting the personal space
 * later does not resurrect it on the next request.
 */
export async function ensureUserBootstrap(
  identity: AuthIdentity
): Promise<AuthenticatedUser> {
  let user = await findUserById(identity.id);
  let needsDefaultSpace = false;

  if (!user) {
    // Fallback for local databases without the auth trigger.
    await upsertUserFromAuth(identity);
    user = await findUserById(identity.id);
    needsDefaultSpace = true;
  }

  if (!user) {
    throw new Error("Failed to bootstrap the authenticated user profile");
  }

  if (!user.username) {
    const preferred = identity.username?.trim().toLowerCase();
    const canUsePreferred =
      preferred !== undefined &&
      USERNAME_REGEX.test(preferred) &&
      !RESERVED_USERNAMES.has(preferred) &&
      !(await usernameExists(preferred, user.id));

    if (canUsePreferred) {
      try {
        await updateUserProfile(user.id, { username: preferred });
      } catch (err) {
        // Another request may have claimed the preferred name between the
        // availability check and the write.
        if (!isUsernameDuplicateKeyError(err)) throw err;
        await writeUniqueUsername(
          user.id,
          identity.email?.split("@")[0] || identity.name || "user"
        );
      }
    } else {
      await writeUniqueUsername(
        user.id,
        identity.email?.split("@")[0] || identity.name || "user"
      );
    }

    user = (await findUserById(user.id)) ?? user;
    needsDefaultSpace = true;
  }

  if (needsDefaultSpace) {
    await ensureDefaultSpace({
      userId: user.id,
      email: user.email,
      name: user.name,
      username: user.username,
    });
  }

  return {
    id: user.id,
    userId: user.id,
    name: user.name || identity.name || "Ledg User",
    username: user.username,
    email: user.email,
    image: user.image ?? identity.image ?? null,
    emailVerified: user.emailVerified,
  };
}
