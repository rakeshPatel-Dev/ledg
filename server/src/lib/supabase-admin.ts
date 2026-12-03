import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { getSupabaseServiceRoleKey, getSupabaseUrl } from "../config/env.js";

let adminClient: SupabaseClient | null = null;

/**
 * Service-role Supabase client. Only the API uses it (account deletion);
 * it must never be bundled into the client application.
 */
export function getSupabaseAdmin(): SupabaseClient {
  if (!adminClient) {
    adminClient = createClient(getSupabaseUrl(), getSupabaseServiceRoleKey(), {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
        detectSessionInUrl: false,
      },
    });
  }
  return adminClient;
}

/**
 * Merges app-owned fields into the Supabase user metadata. The auth trigger
 * copies `name` back into `public.users` on auth updates, so keeping the two
 * in sync prevents a later email change from reverting a renamed profile.
 */
export async function updateSupabaseUserMetadata(
  userId: string,
  metadata: Record<string, string>
): Promise<void> {
  const admin = getSupabaseAdmin();

  const { data, error } = await admin.auth.admin.getUserById(userId);
  if (error) throw error;

  const { error: updateError } = await admin.auth.admin.updateUserById(userId, {
    user_metadata: { ...(data.user.user_metadata ?? {}), ...metadata },
  });
  if (updateError) throw updateError;
}
