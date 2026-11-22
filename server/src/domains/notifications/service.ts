import { and, count, desc, eq } from "drizzle-orm";

import { db } from "../../db/client.js";
import { notificationPreferences, notifications } from "../../db/schema.js";
import {
  renderNotification,
  TRANSACTION_ACTIVITY_MODES,
  type NotificationData,
  type NotificationType,
  type TransactionActivityMode,
} from "../../shared/index.js";
import { NotFoundError, BadRequestError } from "../../common/errors/index.js";
import { isUuid } from "../../shared/index.js";
import { redis } from "../../config/redis.js";
import { logger } from "../../config/logger.js";

export interface NotificationRecord {
  id: string;
  userId: string;
  type: NotificationType;
  title: string;
  message: string;
  read: boolean;
  data: NotificationData;
  createdAt: Date;
  updatedAt: Date;
}

export interface NotificationPreferenceRecord {
  userId: string;
  transactionActivity: TransactionActivityMode;
  inviteEvents: boolean;
  memberChanges: boolean;
  createdAt: Date;
  updatedAt: Date;
}

// ─── Transaction spam suppression ──────────────────────────────────────────
// Threshold: max `SPAM_THRESHOLD` notifications per 60s per actor/space pair.
// When Redis is configured (Vercel/production) the window is global across
// server instances via a sorted-set with a TTL; otherwise a per-process Map
// fallback keeps local dev working (per-instance only — see M1).

const SPAM_WINDOW_MS = 60_000; // 1 minute
const SPAM_THRESHOLD = 10; // max 10 notifications per minute per actor/space
const SPAM_KEY_PREFIX = "notif:spam:";

// Per-process fallback store (used only when Upstash env vars are absent).
const spamWindow = new Map<string, number[]>();

function spamKey(actorId: string, spaceId: string): string {
  return `${SPAM_KEY_PREFIX}${actorId}:${spaceId}`;
}

async function isSpamSuppressed(actorId: string, spaceId?: string): Promise<boolean> {
  if (!spaceId) return false;
  const key = spamKey(actorId, spaceId);
  const now = Date.now();
  const windowStart = now - SPAM_WINDOW_MS;

  if (redis) {
    try {
      // Sorted-set sliding window: drop timestamps older than the window, count
      // what remains, then (if under threshold) add the current timestamp with
      // a TTL so the key self-expires.
      const member = `${now}-${Math.random().toString(36).slice(2)}`;
      const pipeline = redis
        .pipeline()
        .zremrangebyscore(key, 0, windowStart)
        .zcard(key)
        .zadd(key, { score: now, member })
        .expire(key, Math.ceil(SPAM_WINDOW_MS / 1000) + 60);

      const [, count] = await pipeline.exec<Array<number | null>>();

      if ((count ?? 0) >= SPAM_THRESHOLD) {
        // Over threshold — this notification is suppressed. The timestamp was
        // already added; the next call within the window reflects it.
        return true;
      }
      return false;
    } catch (error) {
      // The window is best-effort. A Redis outage must not drop the
      // notification, so fall through to the per-process window instead.
      logger.warn(
        { err: error },
        "Notification spam window unavailable, using local fallback"
      );
    }
  }

  return localSpamCheck(key, now);
}

// Per-process fallback (local dev, or when Upstash is unreachable).
function localSpamCheck(key: string, now: number): boolean {
  const timestamps = (spamWindow.get(key) || []).filter((t) => now - t < SPAM_WINDOW_MS);

  if (timestamps.length >= SPAM_THRESHOLD) {
    return true;
  }

  timestamps.push(now);
  spamWindow.set(key, timestamps);
  scheduleSpamPrune();
  return false;
}

// Periodically evict stale keys so idle actor/space pairs don't leak
// entries forever. The timer is unref'd so a long-running process never
// keeps itself alive, and it is started lazily on first use.
let spamPruneTimer: NodeJS.Timeout | null = null;
function scheduleSpamPrune(): void {
  if (spamPruneTimer) return;
  spamPruneTimer = setInterval(pruneSpamWindow, SPAM_WINDOW_MS);
  spamPruneTimer.unref?.();
}

function pruneSpamWindow(now: number = Date.now()): void {
  for (const [key, timestamps] of spamWindow) {
    const alive = timestamps.filter((t) => now - t < SPAM_WINDOW_MS);
    if (alive.length === 0) {
      spamWindow.delete(key);
    } else {
      spamWindow.set(key, alive);
    }
  }
}

function toPreferenceRecord(
  row: typeof notificationPreferences.$inferSelect
): NotificationPreferenceRecord {
  return {
    userId: row.userId,
    transactionActivity: row.transactionActivity as TransactionActivityMode,
    inviteEvents: row.inviteEvents,
    memberChanges: row.memberChanges,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function getPreferences(
  userId: string
): Promise<NotificationPreferenceRecord> {
  await db
    .insert(notificationPreferences)
    .values({ userId })
    .onConflictDoNothing({ target: notificationPreferences.userId });

  const [row] = await db
    .select()
    .from(notificationPreferences)
    .where(eq(notificationPreferences.userId, userId))
    .limit(1);

  if (!row) {
    throw new Error("Failed to load notification preferences");
  }

  // `daily_digest` was removed from TRANSACTION_ACTIVITY_MODES. Rows written
  // before that removal are treated as "off" — the old mode never delivered
  // anything, so "off" matches the behaviour users actually experienced. Heal
  // the row so the next write is valid again.
  const activity = row.transactionActivity as string;
  if (!(TRANSACTION_ACTIVITY_MODES as readonly string[]).includes(activity)) {
    await db
      .update(notificationPreferences)
      .set({ transactionActivity: "off", updatedAt: new Date() })
      .where(eq(notificationPreferences.userId, userId))
      .catch((error: unknown) => {
        logger.warn({ err: error }, "Failed to heal legacy notification preference");
      });
    return toPreferenceRecord({ ...row, transactionActivity: "off" });
  }

  return toPreferenceRecord(row);
}

export async function updatePreferences(
  userId: string,
  updates: {
    transactionActivity?: TransactionActivityMode;
    inviteEvents?: boolean;
    memberChanges?: boolean;
  }
): Promise<NotificationPreferenceRecord> {
  const [row] = await db
    .insert(notificationPreferences)
    .values({ userId, ...updates })
    .onConflictDoUpdate({
      target: notificationPreferences.userId,
      set: { ...updates, updatedAt: new Date() },
    })
    .returning();

  return toPreferenceRecord(row);
}

export interface NotifyParams {
  userId: string;
  type: NotificationType;
  data?: NotificationData;
  /** Which copy variant to use for multi-message types (e.g. ownership_transferred). */
  variant?: string;
  /** Optional manual overrides that win over the shared template. */
  title?: string;
  message?: string;
}

export async function notify({
  userId,
  type,
  data = {},
  variant,
  title,
  message,
}: NotifyParams): Promise<NotificationRecord | null> {
  const template = renderNotification(type, data as Record<string, unknown>, variant);
  // Check recipient preferences
  const prefs = await getPreferences(userId);

  if (type === "transaction_added" || type === "transaction_modified") {
    if (prefs.transactionActivity !== "realtime") {
      return null;
    }
    // Spam suppression only applies to the bulk "added" path; edits are
    // user-initiated and far less frequent.
    if (
      type === "transaction_added" &&
      data.actorId &&
      (await isSpamSuppressed(data.actorId, data.spaceId))
    ) {
      return null;
    }
  }

  if (
    (type === "space_invite" ||
      type === "invite_accepted" ||
      type === "invite_rejected") &&
    prefs.inviteEvents === false
  ) {
    return null;
  }

  if (
    (type === "member_joined" ||
      type === "member_left" ||
      type === "member_removed" ||
      type === "ownership_transferred") &&
    prefs.memberChanges === false
  ) {
    return null;
  }

  // NOTE: `space_deleted` intentionally bypasses all preferences — it is a
  // direct-action, irreversible event and members must always learn their
  // space is gone. This is documented in the prefs UI.

  const [row] = await db
    .insert(notifications)
    .values({
      userId,
      type,
      title: title ?? template.title,
      message: message ?? template.message,
      read: false,
      data,
    })
    .returning();

  return toNotificationRecord(row);
}

export async function notifyMembers({
  recipientIds,
  type,
  variant,
  data = {},
  title,
  message,
}: {
  recipientIds: string[];
  type: NotificationType;
  variant?: string;
  data?: NotificationData;
  title?: string;
  message?: string;
}): Promise<void> {
  await Promise.allSettled(
    recipientIds.map((id) =>
      notify({
        userId: id,
        type,
        variant,
        data,
        title,
        message,
      })
    )
  );
}

function toNotificationRecord(
  row: typeof notifications.$inferSelect
): NotificationRecord {
  return {
    id: row.id,
    userId: row.userId,
    type: row.type as NotificationType,
    title: row.title,
    message: row.message,
    read: row.read,
    data: row.data,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function listNotifications(userId: string, page = 1, pageSize = 20) {
  const offset = (page - 1) * pageSize;

  const [items, totalRow, unreadRow] = await Promise.all([
    db
      .select()
      .from(notifications)
      .where(eq(notifications.userId, userId))
      .orderBy(desc(notifications.createdAt))
      .offset(offset)
      .limit(pageSize),
    db
      .select({ value: count() })
      .from(notifications)
      .where(eq(notifications.userId, userId)),
    db
      .select({ value: count() })
      .from(notifications)
      .where(and(eq(notifications.userId, userId), eq(notifications.read, false))),
  ]);

  const total = totalRow[0]?.value ?? 0;

  return {
    items: items.map(toNotificationRecord),
    total,
    unreadCount: unreadRow[0]?.value ?? 0,
    page,
    pageSize,
    totalPages: Math.ceil(total / pageSize) || 1,
  };
}

export async function markAsRead(
  userId: string,
  notificationId: string
): Promise<NotificationRecord> {
  if (!isUuid(notificationId)) {
    throw new BadRequestError("Invalid notification id");
  }

  const [row] = await db
    .update(notifications)
    .set({ read: true, updatedAt: new Date() })
    .where(and(eq(notifications.id, notificationId), eq(notifications.userId, userId)))
    .returning();

  if (!row) {
    throw new NotFoundError("Notification");
  }

  return toNotificationRecord(row);
}

export async function markAllAsRead(userId: string): Promise<{ updatedCount: number }> {
  const updated = await db
    .update(notifications)
    .set({ read: true, updatedAt: new Date() })
    .where(and(eq(notifications.userId, userId), eq(notifications.read, false)))
    .returning({ id: notifications.id });

  return { updatedCount: updated.length };
}
