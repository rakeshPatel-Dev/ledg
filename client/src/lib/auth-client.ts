import { createClient } from "@supabase/supabase-js";

/**
 * Supabase browser client. Session persistence and token refresh are handled
 * by supabase-js; the API only ever receives the access token as a bearer
 * header, so there are no auth cookies in this app.
 */
const supabaseUrl = import.meta.env.VITE_SUPABASE_URL ?? "http://127.0.0.1:54321";
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY ?? "public-anon-key";

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
});

/** Absolute URL for Supabase email links (must be in the redirect allow list). */
export function authRedirectUrl(path: string): string {
  return new URL(path, window.location.origin).toString();
}
