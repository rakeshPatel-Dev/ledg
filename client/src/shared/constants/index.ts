export type Currency = "NPR";

export const DEFAULT_CURRENCY: Currency = "NPR";

export const USERNAME_REGEX = /^[a-z0-9_]{3,30}$/;

/** Postgres `uuid` values, used for every domain id. */
export const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID_REGEX.test(value);
}

export const RESERVED_USERNAMES: ReadonlySet<string> = new Set([
  "admin",
  "ledg",
  "api",
  "me",
  "null",
  "undefined",
  "support",
  "help",
  "system",
  "root",
  "anonymous",
  "user",
]);
