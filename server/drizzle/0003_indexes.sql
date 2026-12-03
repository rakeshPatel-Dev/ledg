-- Trigram indexes below back the ILIKE '%term%' search on transaction
-- notes/categories and debt counterparties. pg_trgm ships with Supabase and
-- the official Postgres image.
CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
DROP INDEX "space_invitations_invitee_status_idx";--> statement-breakpoint
DROP INDEX "space_invitations_token_hash_idx";--> statement-breakpoint
DROP INDEX "spaces_is_shared_idx";--> statement-breakpoint
DROP INDEX "spaces_status_idx";--> statement-breakpoint
DROP INDEX "transactions_space_category_idx";--> statement-breakpoint
CREATE INDEX "debt_settlements_transaction_id_idx" ON "debt_settlements" USING btree ("transaction_id") WHERE "debt_settlements"."transaction_id" is not null;--> statement-breakpoint
CREATE INDEX "debts_user_direction_date_idx" ON "debts" USING btree ("user_id","direction","date" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "debts_counterparty_linked_user_idx" ON "debts" USING btree ("counterparty_linked_user_id") WHERE "debts"."counterparty_linked_user_id" is not null;--> statement-breakpoint
CREATE INDEX "debts_transaction_id_idx" ON "debts" USING btree ("transaction_id") WHERE "debts"."transaction_id" is not null;--> statement-breakpoint
CREATE INDEX "debts_counterparty_name_trgm_idx" ON "debts" USING gin ("counterparty_name" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "notifications_created_idx" ON "notifications" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "space_invitations_invitee_status_expires_idx" ON "space_invitations" USING btree ("invitee_email","status","expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "space_invitations_token_hash_unique" ON "space_invitations" USING btree ("token_hash") WHERE "space_invitations"."token_hash" is not null;--> statement-breakpoint
CREATE INDEX "space_invitations_invitee_id_idx" ON "space_invitations" USING btree ("invitee_id") WHERE "space_invitations"."invitee_id" is not null;--> statement-breakpoint
CREATE INDEX "spaces_owner_shared_idx" ON "spaces" USING btree ("owner_id") WHERE "spaces"."is_shared";--> statement-breakpoint
CREATE INDEX "transactions_space_category_date_idx" ON "transactions" USING btree ("space_id","category","date" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "transactions_due_id_idx" ON "transactions" USING btree ("due_id") WHERE "transactions"."due_id" is not null;--> statement-breakpoint
CREATE INDEX "transactions_note_trgm_idx" ON "transactions" USING gin ("note" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "transactions_category_trgm_idx" ON "transactions" USING gin ("category" gin_trgm_ops);