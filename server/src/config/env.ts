import { config } from "dotenv";

config({ path: ".env.local" });

const PRODUCTION_REQUIRED = [
  "NODE_ENV",
  "DATABASE_URL",
  "SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
  "CORS_ORIGIN",
  "RESEND_FROM_EMAIL",
];

/** Supabase project URL without a trailing slash. */
export function getSupabaseUrl(): string {
  const url = process.env.SUPABASE_URL;
  if (!url) {
    throw new Error("SUPABASE_URL is required to verify access tokens");
  }
  return url.replace(/\/+$/, "");
}

/** Service-role key. Server-only; never expose this to the client. */
export function getSupabaseServiceRoleKey(): string {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) {
    throw new Error("SUPABASE_SERVICE_ROLE_KEY is required for account management");
  }
  return key;
}

/**
 * Fails fast when required environment variables are missing in production.
 * In development, sensible localhost defaults are used instead.
 */
export function validateEnv(): void {
  if (process.env.NODE_ENV !== "production") return;

  const missing = PRODUCTION_REQUIRED.filter((key) => !process.env[key]);
  if (missing.length > 0) {
    throw new Error(
      `Missing required environment variables in production: ${missing.join(", ")}`
    );
  }
}
