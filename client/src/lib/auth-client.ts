import { createClient } from "@supabase/supabase-js";

/**
 * Supabase browser client. Session persistence and token refresh are handled
 * by supabase-js; the API only ever receives the access token as a bearer
 * header, so there are no auth cookies in this app.
 */
const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

/**
 * Non-null when the browser client is missing its public configuration. The
 * auth provider renders this instead of silently falling back to an invalid
 * key, which otherwise looks like "signed in but every request is anonymous".
 */
export const supabaseConfigError =
  !supabaseUrl || !supabaseAnonKey
    ? "Supabase is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in client/.env.local, then restart Vite."
    : null;

export const supabase = createClient(
  supabaseUrl ?? "http://127.0.0.1:54321",
  supabaseAnonKey ?? "public-anon-key",
  {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  }
);

/** Absolute URL for Supabase email links (must be in the redirect allow list). */
export function authRedirectUrl(path: string): string {
  return new URL(path, window.location.origin).toString();
}
