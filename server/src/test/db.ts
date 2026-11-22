import { sql } from "../db/client.js";

/**
 * Wipes every domain table between test files. Tests run sequentially (see
 * vitest.config.ts), so a full truncate is the simplest way to keep fixtures
 * independent.
 */
export async function resetDatabase(): Promise<void> {
  await sql`
    truncate table
      notifications,
      notification_preferences,
      idempotency_keys,
      space_invitations,
      debt_settlements,
      debts,
      transactions,
      space_members,
      spaces,
      users
    restart identity cascade
  `;
}
