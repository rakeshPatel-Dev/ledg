-- Circular foreign keys that cannot be declared inside the Drizzle table
-- definitions: transactions.due_id -> debts.id and the reverse links from
-- debts/debt_settlements back to transactions.
--
-- All three are ON DELETE SET NULL so a deleted due or transaction leaves the
-- ledger history intact.

ALTER TABLE public.transactions
  ADD CONSTRAINT transactions_due_id_debts_id_fk
  FOREIGN KEY (due_id) REFERENCES public.debts(id) ON DELETE SET NULL;
--> statement-breakpoint

ALTER TABLE public.debts
  ADD CONSTRAINT debts_transaction_id_transactions_id_fk
  FOREIGN KEY (transaction_id) REFERENCES public.transactions(id) ON DELETE SET NULL;
--> statement-breakpoint

ALTER TABLE public.debt_settlements
  ADD CONSTRAINT debt_settlements_transaction_id_transactions_id_fk
  FOREIGN KEY (transaction_id) REFERENCES public.transactions(id) ON DELETE SET NULL;
