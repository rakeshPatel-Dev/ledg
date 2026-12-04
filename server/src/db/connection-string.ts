import { URL } from "node:url";

/**
 * Vercel cannot reach Supabase's direct database host (IPv6-only), so a
 * direct URL is rewritten to the ap-south-1 transaction pooler.
 *
 * shortcut: assumes the project stays in ap-south-1; remove once Vercel's
 * DATABASE_URL is set to the pooler URL directly.
 */
export function resolveDatabaseUrl(raw: string): string {
  try {
    const url = new URL(raw);
    const match = url.hostname.match(/^db\.([a-z0-9]+)\.supabase\.co$/);
    if (!match) return raw;
    if (url.port && url.port !== "5432") return raw;

    url.hostname = "aws-0-ap-south-1.pooler.supabase.com";
    url.port = "6543";
    url.username = `postgres.${match[1]}`;
    return url.toString();
  } catch {
    return raw;
  }
}
