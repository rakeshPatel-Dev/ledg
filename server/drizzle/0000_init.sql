CREATE TABLE "debt_settlements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"debt_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"space_id" uuid NOT NULL,
	"amount" numeric(12, 2) NOT NULL,
	"date" timestamp with time zone NOT NULL,
	"payment_method" text,
	"note" text DEFAULT '' NOT NULL,
	"transaction_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "debt_settlements_amount_check" CHECK ("debt_settlements"."amount" >= 0),
	CONSTRAINT "debt_settlements_payment_method_check" CHECK ("debt_settlements"."payment_method" is null or "debt_settlements"."payment_method" in ('cash', 'card', 'bank_transfer', 'wallet'))
);
--> statement-breakpoint
CREATE TABLE "debts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"space_id" uuid NOT NULL,
	"direction" text NOT NULL,
	"counterparty_name" text NOT NULL,
	"counterparty_phone" text,
	"counterparty_linked_user_id" uuid,
	"principal" numeric(12, 2) NOT NULL,
	"date" timestamp with time zone NOT NULL,
	"due_date" timestamp with time zone,
	"note" text DEFAULT '' NOT NULL,
	"transaction_id" uuid,
	"status" text DEFAULT 'open' NOT NULL,
	"settled_amount" numeric(12, 2) DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "debts_direction_check" CHECK ("debts"."direction" in ('lent', 'borrowed')),
	CONSTRAINT "debts_status_check" CHECK ("debts"."status" in ('open', 'partially_settled', 'settled')),
	CONSTRAINT "debts_principal_check" CHECK ("debts"."principal" >= 0),
	CONSTRAINT "debts_settled_amount_check" CHECK ("debts"."settled_amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "idempotency_keys" (
	"user_id" uuid NOT NULL,
	"key" text NOT NULL,
	"status_code" integer DEFAULT 200 NOT NULL,
	"response_body" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"pending" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "idempotency_keys_user_id_key_pk" PRIMARY KEY("user_id","key")
);
--> statement-breakpoint
CREATE TABLE "notification_preferences" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"transaction_activity" text DEFAULT 'realtime' NOT NULL,
	"invite_events" boolean DEFAULT true NOT NULL,
	"member_changes" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_preferences_activity_check" CHECK ("notification_preferences"."transaction_activity" in ('realtime', 'off'))
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"type" text NOT NULL,
	"title" text NOT NULL,
	"message" text NOT NULL,
	"read" boolean DEFAULT false NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notifications_type_check" CHECK ("notifications"."type" in ('space_invite', 'invite_accepted', 'invite_rejected', 'member_joined', 'member_left', 'member_removed', 'ownership_transferred', 'transaction_added', 'transaction_modified', 'space_deleted'))
);
--> statement-breakpoint
CREATE TABLE "space_invitations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"space_id" uuid NOT NULL,
	"space_name" text NOT NULL,
	"inviter_id" uuid NOT NULL,
	"inviter_name" text NOT NULL,
	"inviter_username" text,
	"inviter_email" text NOT NULL,
	"invitee_email" text NOT NULL,
	"invitee_id" uuid,
	"invitee_username" text,
	"role" text DEFAULT 'member' NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"token_hash" text,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "space_invitations_role_check" CHECK ("space_invitations"."role" = 'member'),
	CONSTRAINT "space_invitations_status_check" CHECK ("space_invitations"."status" in ('pending', 'accepting', 'accepted', 'rejected', 'canceled')),
	CONSTRAINT "space_invitations_emails_lowercase" CHECK ("space_invitations"."inviter_email" = lower("space_invitations"."inviter_email") and "space_invitations"."invitee_email" = lower("space_invitations"."invitee_email"))
);
--> statement-breakpoint
CREATE TABLE "space_members" (
	"space_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"email" text NOT NULL,
	"name" text NOT NULL,
	"username" text,
	"role" text DEFAULT 'member' NOT NULL,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "space_members_space_id_user_id_pk" PRIMARY KEY("space_id","user_id"),
	CONSTRAINT "space_members_role_check" CHECK ("space_members"."role" in ('owner', 'member')),
	CONSTRAINT "space_members_email_lowercase" CHECK ("space_members"."email" = lower("space_members"."email"))
);
--> statement-breakpoint
CREATE TABLE "spaces" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"name" text NOT NULL,
	"type" text DEFAULT 'personal' NOT NULL,
	"monthly_budget" numeric(12, 2),
	"is_shared" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"deleting_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "spaces_type_check" CHECK ("spaces"."type" in ('personal', 'family', 'trip', 'business')),
	CONSTRAINT "spaces_status_check" CHECK ("spaces"."status" in ('active', 'deleting')),
	CONSTRAINT "spaces_monthly_budget_check" CHECK ("spaces"."monthly_budget" is null or "spaces"."monthly_budget" >= 0)
);
--> statement-breakpoint
CREATE TABLE "transactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"space_id" uuid NOT NULL,
	"category" text NOT NULL,
	"type" text NOT NULL,
	"amount" numeric(12, 2) NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"date" timestamp with time zone NOT NULL,
	"payment_method" text,
	"source" text DEFAULT 'manual' NOT NULL,
	"due_id" uuid,
	"created_by_user_id" uuid NOT NULL,
	"created_by_name" text NOT NULL,
	"created_by_email" text NOT NULL,
	"created_by_username" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "transactions_type_check" CHECK ("transactions"."type" in ('expense', 'income')),
	CONSTRAINT "transactions_amount_check" CHECK ("transactions"."amount" >= 0),
	CONSTRAINT "transactions_source_check" CHECK ("transactions"."source" in ('manual', 'dues', 'voice')),
	CONSTRAINT "transactions_payment_method_check" CHECK ("transactions"."payment_method" is null or "transactions"."payment_method" in ('cash', 'card', 'bank_transfer', 'wallet')),
	CONSTRAINT "transactions_created_by_email_lowercase" CHECK ("transactions"."created_by_email" = lower("transactions"."created_by_email"))
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"name" text NOT NULL,
	"full_name" text,
	"username" text,
	"image" text,
	"email_verified" boolean DEFAULT false NOT NULL,
	"provider" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_email_lowercase" CHECK ("users"."email" = lower("users"."email")),
	CONSTRAINT "users_username_format" CHECK ("users"."username" is null or ("users"."username" = lower("users"."username") and "users"."username" ~ '^[a-z0-9_]{3,30}$'))
);
--> statement-breakpoint
ALTER TABLE "debt_settlements" ADD CONSTRAINT "debt_settlements_debt_id_debts_id_fk" FOREIGN KEY ("debt_id") REFERENCES "public"."debts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "debt_settlements" ADD CONSTRAINT "debt_settlements_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "debt_settlements" ADD CONSTRAINT "debt_settlements_space_id_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "debts" ADD CONSTRAINT "debts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "debts" ADD CONSTRAINT "debts_space_id_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "debts" ADD CONSTRAINT "debts_counterparty_linked_user_id_users_id_fk" FOREIGN KEY ("counterparty_linked_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "idempotency_keys" ADD CONSTRAINT "idempotency_keys_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "space_invitations" ADD CONSTRAINT "space_invitations_space_id_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "space_invitations" ADD CONSTRAINT "space_invitations_inviter_id_users_id_fk" FOREIGN KEY ("inviter_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "space_invitations" ADD CONSTRAINT "space_invitations_invitee_id_users_id_fk" FOREIGN KEY ("invitee_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "space_members" ADD CONSTRAINT "space_members_space_id_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "space_members" ADD CONSTRAINT "space_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spaces" ADD CONSTRAINT "spaces_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_space_id_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "debt_settlements_debt_date_idx" ON "debt_settlements" USING btree ("debt_id","date" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "debt_settlements_user_idx" ON "debt_settlements" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "debt_settlements_space_idx" ON "debt_settlements" USING btree ("space_id");--> statement-breakpoint
CREATE INDEX "debts_user_status_idx" ON "debts" USING btree ("user_id","status");--> statement-breakpoint
CREATE INDEX "debts_user_counterparty_idx" ON "debts" USING btree ("user_id","counterparty_name");--> statement-breakpoint
CREATE INDEX "debts_user_due_date_idx" ON "debts" USING btree ("user_id","due_date");--> statement-breakpoint
CREATE INDEX "debts_user_date_idx" ON "debts" USING btree ("user_id","date" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "debts_space_idx" ON "debts" USING btree ("space_id");--> statement-breakpoint
CREATE INDEX "idempotency_keys_created_idx" ON "idempotency_keys" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "notifications_user_created_idx" ON "notifications" USING btree ("user_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "notifications_user_read_idx" ON "notifications" USING btree ("user_id","read");--> statement-breakpoint
CREATE UNIQUE INDEX "space_invitations_pending_unique" ON "space_invitations" USING btree ("space_id","invitee_email") WHERE "space_invitations"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "space_invitations_invitee_status_idx" ON "space_invitations" USING btree ("invitee_email","status");--> statement-breakpoint
CREATE INDEX "space_invitations_token_hash_idx" ON "space_invitations" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "space_invitations_space_idx" ON "space_invitations" USING btree ("space_id");--> statement-breakpoint
CREATE INDEX "space_invitations_inviter_idx" ON "space_invitations" USING btree ("inviter_id");--> statement-breakpoint
CREATE INDEX "space_members_user_idx" ON "space_members" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "spaces_owner_type_idx" ON "spaces" USING btree ("owner_id","type");--> statement-breakpoint
CREATE INDEX "spaces_is_shared_idx" ON "spaces" USING btree ("is_shared");--> statement-breakpoint
CREATE INDEX "spaces_status_idx" ON "spaces" USING btree ("status");--> statement-breakpoint
CREATE INDEX "transactions_space_date_idx" ON "transactions" USING btree ("space_id","date" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "transactions_space_type_date_idx" ON "transactions" USING btree ("space_id","type","date" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "transactions_space_source_date_idx" ON "transactions" USING btree ("space_id","source","date" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "transactions_type_date_idx" ON "transactions" USING btree ("type","date" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "transactions_space_category_idx" ON "transactions" USING btree ("space_id","category");--> statement-breakpoint
CREATE INDEX "transactions_created_by_user_idx" ON "transactions" USING btree ("created_by_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_unique" ON "users" USING btree ("email");--> statement-breakpoint
CREATE UNIQUE INDEX "users_username_unique" ON "users" USING btree ("username");