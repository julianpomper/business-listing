-- Change audit_logs.account_id FK from ON DELETE CASCADE to ON DELETE RESTRICT
-- Audit records must be immutable: deleting an account should be blocked if audit logs exist.
ALTER TABLE "audit_logs" DROP CONSTRAINT "audit_logs_account_id_accounts_id_fk";--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE restrict ON UPDATE no action;
