CREATE TABLE "exec_paper_fill" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "exec_paper_fill_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"intent_id" text NOT NULL,
	"execution_id" text NOT NULL,
	"quantity" numeric(30, 12) NOT NULL,
	"price" numeric(24, 10) NOT NULL,
	"executed_at" timestamp with time zone,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "exec_intent_event" ADD COLUMN "occurred_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "exec_paper_fill" ADD CONSTRAINT "exec_paper_fill_intent_id_exec_intent_id_fk" FOREIGN KEY ("intent_id") REFERENCES "public"."exec_intent"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "exec_paper_fill_execution_unique" ON "exec_paper_fill" USING btree ("execution_id");--> statement-breakpoint
CREATE INDEX "exec_paper_fill_intent_idx" ON "exec_paper_fill" USING btree ("intent_id");--> statement-breakpoint
-- Paper executions are facts reported by the broker: append-only, like simulated fills.
CREATE TRIGGER "exec_paper_fill_append_only" BEFORE UPDATE OR DELETE ON "exec_paper_fill" FOR EACH ROW EXECUTE FUNCTION "finance_os_forbid_ledger_mutation"();--> statement-breakpoint
CREATE TRIGGER "exec_paper_fill_no_truncate" BEFORE TRUNCATE ON "exec_paper_fill" FOR EACH STATEMENT EXECUTE FUNCTION "finance_os_forbid_ledger_truncate"();--> statement-breakpoint
-- The paper journal records the broker's order id on the intent once it is known:
-- it may go from NULL to a value exactly once and never change afterwards. Every
-- other column of an order stays immutable after creation (0046).
CREATE OR REPLACE FUNCTION "finance_os_exec_intent_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	IF TG_OP = 'DELETE' THEN
		RAISE EXCEPTION 'exec_intent rows are never deleted' USING ERRCODE = 'restrict_violation';
	END IF;
	IF OLD.broker_order_id IS NOT NULL AND NEW.broker_order_id IS DISTINCT FROM OLD.broker_order_id THEN
		RAISE EXCEPTION 'exec_intent: the broker order id is recorded once and never changed' USING ERRCODE = 'restrict_violation';
	END IF;
	IF (to_jsonb(NEW) - 'state' - 'updated_at' - 'broker_order_id') IS DISTINCT FROM (to_jsonb(OLD) - 'state' - 'updated_at' - 'broker_order_id') THEN
		RAISE EXCEPTION 'exec_intent: only state and updated_at may change after creation' USING ERRCODE = 'restrict_violation';
	END IF;
	RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TABLE "ops_backup_run" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "ops_backup_run_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"kind" text NOT NULL,
	"passed" boolean NOT NULL,
	"dump_file" text NOT NULL,
	"detail" jsonb NOT NULL,
	"completed_at" timestamp with time zone NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "ops_backup_run_kind_completed_idx" ON "ops_backup_run" USING btree ("kind","completed_at");--> statement-breakpoint
-- Backup and restore-verification runs are evidence: append-only.
CREATE TRIGGER "ops_backup_run_append_only" BEFORE UPDATE OR DELETE ON "ops_backup_run" FOR EACH ROW EXECUTE FUNCTION "finance_os_forbid_ledger_mutation"();--> statement-breakpoint
CREATE TRIGGER "ops_backup_run_no_truncate" BEFORE TRUNCATE ON "ops_backup_run" FOR EACH STATEMENT EXECUTE FUNCTION "finance_os_forbid_ledger_truncate"();
