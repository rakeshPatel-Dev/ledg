import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import {
  DEBT_DIRECTIONS,
  DEBT_STATUSES,
  INVITATION_STATUSES,
  NOTIFICATION_TYPES,
  PAYMENT_METHODS,
  SPACE_ROLES,
  SPACE_TYPES,
  TRANSACTION_ACTIVITY_MODES,
  TRANSACTION_SOURCES,
  TRANSACTION_TYPES,
  type NotificationData,
} from "../shared/index.js";

/**
 * Postgres schema for Ledg.
 *
 * The `public.users.id` foreign key to `auth.users` and the Supabase auth
 * triggers live in `drizzle/0001_auth.sql` because Drizzle must not own the
 * `auth` schema. Everything below is owned by Drizzle Kit.
 */

const inList = (values: readonly string[]) =>
  sql.raw(values.map((value) => `'${value}'`).join(", "));

const id = () => uuid("id").primaryKey().defaultRandom();

const money = (name: string) =>
  numeric(name, { precision: 12, scale: 2, mode: "number" });

const timestamps = () => ({
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const users = pgTable(
  "users",
  {
    // FK to auth.users(id) is added in 0001_auth.sql.
    id: id(),
    email: text("email").notNull(),
    name: text("name").notNull(),
    fullName: text("full_name"),
    username: text("username"),
    image: text("image"),
    emailVerified: boolean("email_verified").notNull().default(false),
    provider: text("provider"),
    // Day of month the user's budget cycle starts on. Clamped to the month's
    // real last day when it does not exist (31 → 28/29 in February).
    monthStartDay: integer("month_start_day").notNull().default(1),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("users_email_unique").on(t.email),
    uniqueIndex("users_username_unique").on(t.username),
    check("users_month_start_day_check", sql`${t.monthStartDay} between 1 and 31`),
    check("users_email_lowercase", sql`${t.email} = lower(${t.email})`),
    check(
      "users_username_format",
      sql`${t.username} is null or (${t.username} = lower(${t.username}) and ${t.username} ~ '^[a-z0-9_]{3,30}$')`
    ),
  ]
);

export const spaces = pgTable(
  "spaces",
  {
    id: id(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    type: text("type").notNull().default("personal"),
    monthlyBudget: money("monthly_budget"),
    isShared: boolean("is_shared").notNull().default(false),
    status: text("status").notNull().default("active"),
    deletingAt: timestamp("deleting_at", { withTimezone: true }),
    ...timestamps(),
  },
  (t) => [
    index("spaces_owner_type_idx").on(t.ownerId, t.type),
    // Account deletion looks up the shared spaces a user owns; the partial
    // index keeps that check cheap without indexing every personal space.
    index("spaces_owner_shared_idx")
      .on(t.ownerId)
      .where(sql`${t.isShared}`),
    check("spaces_type_check", sql`${t.type} in (${inList(SPACE_TYPES)})`),
    check("spaces_status_check", sql`${t.status} in ('active', 'deleting')`),
    check(
      "spaces_monthly_budget_check",
      sql`${t.monthlyBudget} is null or ${t.monthlyBudget} >= 0`
    ),
  ]
);

export const spaceMembers = pgTable(
  "space_members",
  {
    spaceId: uuid("space_id")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    name: text("name").notNull(),
    username: text("username"),
    role: text("role").notNull().default("member"),
    joinedAt: timestamp("joined_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.spaceId, t.userId] }),
    index("space_members_user_idx").on(t.userId),
    check("space_members_role_check", sql`${t.role} in (${inList(SPACE_ROLES)})`),
    check("space_members_email_lowercase", sql`${t.email} = lower(${t.email})`),
  ]
);

export const transactions = pgTable(
  "transactions",
  {
    id: id(),
    spaceId: uuid("space_id")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    category: text("category").notNull(),
    type: text("type").notNull(),
    amount: money("amount").notNull(),
    note: text("note").notNull().default(""),
    date: timestamp("date", { withTimezone: true }).notNull(),
    paymentMethod: text("payment_method"),
    source: text("source").notNull().default("manual"),
    // FK to debts(id) is added in 0002_constraints.sql to avoid a circular
    // dependency between transactions and debts at schema-build time.
    dueId: uuid("due_id"),
    // Snapshot columns: transactions keep the creator's display data even if
    // the user is deleted, so there is deliberately no FK here.
    createdByUserId: uuid("created_by_user_id").notNull(),
    createdByName: text("created_by_name").notNull(),
    createdByEmail: text("created_by_email").notNull(),
    createdByUsername: text("created_by_username"),
    ...timestamps(),
  },
  (t) => [
    index("transactions_space_date_idx").on(t.spaceId, t.date.desc()),
    index("transactions_space_type_date_idx").on(t.spaceId, t.type, t.date.desc()),
    index("transactions_space_source_date_idx").on(t.spaceId, t.source, t.date.desc()),
    index("transactions_type_date_idx").on(t.type, t.date.desc()),
    index("transactions_space_category_date_idx").on(
      t.spaceId,
      t.category,
      t.date.desc()
    ),
    index("transactions_created_by_user_idx").on(t.createdByUserId),
    // FK indexes for ON DELETE SET NULL; partial keeps them small because the
    // vast majority of rows are manual transactions.
    index("transactions_due_id_idx")
      .on(t.dueId)
      .where(sql`${t.dueId} is not null`),
    // Keyword search uses ILIKE '%term%' on note and category, which a btree
    // cannot serve. Trigram GIN indexes are created in 0003_indexes.sql.
    index("transactions_note_trgm_idx").using("gin", sql`${t.note} gin_trgm_ops`),
    index("transactions_category_trgm_idx").using("gin", sql`${t.category} gin_trgm_ops`),
    check("transactions_type_check", sql`${t.type} in (${inList(TRANSACTION_TYPES)})`),
    check("transactions_amount_check", sql`${t.amount} >= 0`),
    check(
      "transactions_source_check",
      sql`${t.source} in (${inList(TRANSACTION_SOURCES)})`
    ),
    check(
      "transactions_payment_method_check",
      sql`${t.paymentMethod} is null or ${t.paymentMethod} in (${inList(PAYMENT_METHODS)})`
    ),
    check(
      "transactions_created_by_email_lowercase",
      sql`${t.createdByEmail} = lower(${t.createdByEmail})`
    ),
  ]
);

export const debts = pgTable(
  "debts",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    spaceId: uuid("space_id")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    direction: text("direction").notNull(),
    counterpartyName: text("counterparty_name").notNull(),
    counterpartyPhone: text("counterparty_phone"),
    counterpartyLinkedUserId: uuid("counterparty_linked_user_id").references(
      () => users.id,
      { onDelete: "set null" }
    ),
    principal: money("principal").notNull(),
    date: timestamp("date", { withTimezone: true }).notNull(),
    dueDate: timestamp("due_date", { withTimezone: true }),
    note: text("note").notNull().default(""),
    // FK to transactions(id) is added in 0002_constraints.sql.
    transactionId: uuid("transaction_id"),
    status: text("status").notNull().default("open"),
    settledAmount: money("settled_amount").notNull().default(0),
    ...timestamps(),
  },
  (t) => [
    index("debts_user_status_idx").on(t.userId, t.status),
    index("debts_user_counterparty_idx").on(t.userId, t.counterpartyName),
    index("debts_user_due_date_idx").on(t.userId, t.dueDate),
    index("debts_user_date_idx").on(t.userId, t.date.desc()),
    index("debts_user_direction_date_idx").on(t.userId, t.direction, t.date.desc()),
    index("debts_space_idx").on(t.spaceId),
    index("debts_counterparty_linked_user_idx")
      .on(t.counterpartyLinkedUserId)
      .where(sql`${t.counterpartyLinkedUserId} is not null`),
    index("debts_transaction_id_idx")
      .on(t.transactionId)
      .where(sql`${t.transactionId} is not null`),
    index("debts_counterparty_name_trgm_idx").using(
      "gin",
      sql`${t.counterpartyName} gin_trgm_ops`
    ),
    check("debts_direction_check", sql`${t.direction} in (${inList(DEBT_DIRECTIONS)})`),
    check("debts_status_check", sql`${t.status} in (${inList(DEBT_STATUSES)})`),
    check("debts_principal_check", sql`${t.principal} >= 0`),
    check("debts_settled_amount_check", sql`${t.settledAmount} >= 0`),
  ]
);

export const debtSettlements = pgTable(
  "debt_settlements",
  {
    id: id(),
    debtId: uuid("debt_id")
      .notNull()
      .references(() => debts.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    spaceId: uuid("space_id")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    amount: money("amount").notNull(),
    date: timestamp("date", { withTimezone: true }).notNull(),
    paymentMethod: text("payment_method"),
    note: text("note").notNull().default(""),
    // FK to transactions(id) is added in 0002_constraints.sql.
    transactionId: uuid("transaction_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("debt_settlements_debt_date_idx").on(t.debtId, t.date.desc()),
    index("debt_settlements_user_idx").on(t.userId),
    index("debt_settlements_space_idx").on(t.spaceId),
    index("debt_settlements_transaction_id_idx")
      .on(t.transactionId)
      .where(sql`${t.transactionId} is not null`),
    check("debt_settlements_amount_check", sql`${t.amount} >= 0`),
    check(
      "debt_settlements_payment_method_check",
      sql`${t.paymentMethod} is null or ${t.paymentMethod} in (${inList(PAYMENT_METHODS)})`
    ),
  ]
);

export const spaceInvitations = pgTable(
  "space_invitations",
  {
    id: id(),
    spaceId: uuid("space_id")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    spaceName: text("space_name").notNull(),
    inviterId: uuid("inviter_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    inviterName: text("inviter_name").notNull(),
    inviterUsername: text("inviter_username"),
    inviterEmail: text("inviter_email").notNull(),
    inviteeEmail: text("invitee_email").notNull(),
    inviteeId: uuid("invitee_id").references(() => users.id, { onDelete: "set null" }),
    inviteeUsername: text("invitee_username"),
    role: text("role").notNull().default("member"),
    status: text("status").notNull().default("pending"),
    tokenHash: text("token_hash"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("space_invitations_pending_unique")
      .on(t.spaceId, t.inviteeEmail)
      .where(sql`${t.status} = 'pending'`),
    index("space_invitations_invitee_status_expires_idx").on(
      t.inviteeEmail,
      t.status,
      t.expiresAt
    ),
    // Token hashes are unique when present; pending email invitations have no
    // token, so the uniqueness is partial.
    uniqueIndex("space_invitations_token_hash_unique")
      .on(t.tokenHash)
      .where(sql`${t.tokenHash} is not null`),
    index("space_invitations_space_idx").on(t.spaceId),
    index("space_invitations_inviter_idx").on(t.inviterId),
    index("space_invitations_invitee_id_idx")
      .on(t.inviteeId)
      .where(sql`${t.inviteeId} is not null`),
    check("space_invitations_role_check", sql`${t.role} = 'member'`),
    check(
      "space_invitations_status_check",
      sql`${t.status} in (${inList(INVITATION_STATUSES)})`
    ),
    check(
      "space_invitations_emails_lowercase",
      sql`${t.inviterEmail} = lower(${t.inviterEmail}) and ${t.inviteeEmail} = lower(${t.inviteeEmail})`
    ),
  ]
);

export const notifications = pgTable(
  "notifications",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    title: text("title").notNull(),
    message: text("message").notNull(),
    read: boolean("read").notNull().default(false),
    data: jsonb("data").$type<NotificationData>().notNull().default({}),
    ...timestamps(),
  },
  (t) => [
    index("notifications_user_created_idx").on(t.userId, t.createdAt.desc()),
    index("notifications_user_read_idx").on(t.userId, t.read),
    // Serves the pg_cron 90-day purge; the per-user index cannot.
    index("notifications_created_idx").on(t.createdAt),
    check("notifications_type_check", sql`${t.type} in (${inList(NOTIFICATION_TYPES)})`),
  ]
);

export const notificationPreferences = pgTable(
  "notification_preferences",
  {
    userId: uuid("user_id")
      .primaryKey()
      .references(() => users.id, { onDelete: "cascade" }),
    transactionActivity: text("transaction_activity").notNull().default("realtime"),
    inviteEvents: boolean("invite_events").notNull().default(true),
    memberChanges: boolean("member_changes").notNull().default(true),
    ...timestamps(),
  },
  (t) => [
    check(
      "notification_preferences_activity_check",
      sql`${t.transactionActivity} in (${inList(TRANSACTION_ACTIVITY_MODES)})`
    ),
  ]
);

export const idempotencyKeys = pgTable(
  "idempotency_keys",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    statusCode: integer("status_code").notNull().default(200),
    responseBody: jsonb("response_body")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    pending: boolean("pending").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.key] }),
    index("idempotency_keys_created_idx").on(t.createdAt),
  ]
);

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type Space = typeof spaces.$inferSelect;
export type NewSpace = typeof spaces.$inferInsert;
export type SpaceMember = typeof spaceMembers.$inferSelect;
export type NewSpaceMember = typeof spaceMembers.$inferInsert;
export type Transaction = typeof transactions.$inferSelect;
export type NewTransaction = typeof transactions.$inferInsert;
export type Debt = typeof debts.$inferSelect;
export type NewDebt = typeof debts.$inferInsert;
export type DebtSettlement = typeof debtSettlements.$inferSelect;
export type NewDebtSettlement = typeof debtSettlements.$inferInsert;
export type SpaceInvitation = typeof spaceInvitations.$inferSelect;
export type NewSpaceInvitation = typeof spaceInvitations.$inferInsert;
export type Notification = typeof notifications.$inferSelect;
export type NewNotification = typeof notifications.$inferInsert;
export type NotificationPreference = typeof notificationPreferences.$inferSelect;
export type NewNotificationPreference = typeof notificationPreferences.$inferInsert;
export type IdempotencyKey = typeof idempotencyKeys.$inferSelect;
export type NewIdempotencyKey = typeof idempotencyKeys.$inferInsert;
