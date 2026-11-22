import { and, eq } from "drizzle-orm";

import { db } from "../../db/client.js";
import { idempotencyKeys } from "../../db/schema.js";
import { BadRequestError } from "../../common/errors/index.js";

// Idempotency keys are client-generated opaque identifiers. We accept a
// reasonable ASCII range (UUIDs and similar) and enforce a length bound so a
// garbage header can't be used to grow the table.
const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9._:-]{8,128}$/;

export function validateIdempotencyKey(key: string): void {
  if (!IDEMPOTENCY_KEY_RE.test(key)) {
    throw new BadRequestError(
      "Invalid Idempotency-Key. Use 8–128 characters (letters, digits, . _ : -)."
    );
  }
}

/**
 * Check whether a completed response is already cached for this key.
 * Returns null if no record exists, or the record is still pending (in-flight).
 */
export async function getCachedResponse(
  userId: string,
  key: string
): Promise<{ statusCode: number; responseBody: Record<string, unknown> } | null> {
  const [record] = await db
    .select({
      statusCode: idempotencyKeys.statusCode,
      responseBody: idempotencyKeys.responseBody,
    })
    .from(idempotencyKeys)
    .where(
      and(
        eq(idempotencyKeys.userId, userId),
        eq(idempotencyKeys.key, key),
        eq(idempotencyKeys.pending, false)
      )
    )
    .limit(1);

  return record ?? null;
}

/**
 * Try to acquire an idempotency lease. Inserts a `pending: true` placeholder
 * to block concurrent requests with the same key.
 *
 * - Returns `"acquired"` when the insert succeeds — caller should proceed.
 * - Returns `"completed"` when a finished response already exists — caller
 *   should return the cached result.
 * - Returns `"pending"` when another request is still in flight — caller
 *   should wait/retry or return 409.
 */
export async function acquireLease(
  userId: string,
  key: string
): Promise<"acquired" | "completed" | "pending"> {
  const inserted = await db
    .insert(idempotencyKeys)
    .values({
      userId,
      key,
      pending: true,
      statusCode: 200,
      responseBody: {},
    })
    .onConflictDoNothing({
      target: [idempotencyKeys.userId, idempotencyKeys.key],
    })
    .returning({ key: idempotencyKeys.key });

  if (inserted.length > 0) return "acquired";

  const [existing] = await db
    .select({
      pending: idempotencyKeys.pending,
    })
    .from(idempotencyKeys)
    .where(and(eq(idempotencyKeys.userId, userId), eq(idempotencyKeys.key, key)))
    .limit(1);

  // Shouldn't happen, but treat a vanished row as acquired.
  if (!existing) return "acquired";
  return existing.pending ? "pending" : "completed";
}

/** Finalize a lease by writing the actual response. */
export async function finalizeLease(
  userId: string,
  key: string,
  statusCode: number,
  responseBody: Record<string, unknown>
): Promise<void> {
  await db
    .update(idempotencyKeys)
    .set({ statusCode, responseBody, pending: false })
    .where(and(eq(idempotencyKeys.userId, userId), eq(idempotencyKeys.key, key)));
}

/**
 * Release an in-flight lease after a handler failure so a retry with the same
 * key can acquire a fresh lease. Only removes the pending placeholder; a
 * completed (finalized) response is left intact.
 */
export async function releaseLease(userId: string, key: string): Promise<void> {
  await db
    .delete(idempotencyKeys)
    .where(
      and(
        eq(idempotencyKeys.userId, userId),
        eq(idempotencyKeys.key, key),
        eq(idempotencyKeys.pending, true)
      )
    );
}

/**
 * @deprecated Use acquireLease + finalizeLease instead. Kept for backward compat.
 */
export async function storeCachedResponse(
  userId: string,
  key: string,
  statusCode: number,
  responseBody: Record<string, unknown>
): Promise<void> {
  await db
    .insert(idempotencyKeys)
    .values({ userId, key, statusCode, responseBody, pending: false })
    .onConflictDoUpdate({
      target: [idempotencyKeys.userId, idempotencyKeys.key],
      set: { statusCode, responseBody, pending: false },
    });
}
