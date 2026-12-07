CREATE TABLE "reg_rule_verification" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "reg_rule_verification_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"rule_key" text NOT NULL,
	"version" integer NOT NULL,
	"verified_at" timestamp with time zone NOT NULL,
	"source_url" text NOT NULL,
	"verified_by" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "reg_rule_verification_rule_idx" ON "reg_rule_verification" USING btree ("rule_key","version");--> statement-breakpoint
-- Verifications are facts: never updated, never deleted.
CREATE TRIGGER "reg_rule_verification_append_only" BEFORE UPDATE OR DELETE ON "reg_rule_verification" FOR EACH ROW EXECUTE FUNCTION "finance_os_forbid_ledger_mutation"();
--> statement-breakpoint
CREATE TRIGGER "reg_rule_verification_no_truncate" BEFORE TRUNCATE ON "reg_rule_verification" FOR EACH STATEMENT EXECUTE FUNCTION "finance_os_forbid_ledger_truncate"();
