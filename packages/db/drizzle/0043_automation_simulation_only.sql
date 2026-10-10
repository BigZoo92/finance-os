CREATE TABLE "exec_approval" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "exec_approval_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"intent_id" text NOT NULL,
	"challenge_hash" text NOT NULL,
	"method" text NOT NULL,
	"approved_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "exec_intent" (
	"id" text PRIMARY KEY NOT NULL,
	"environment" text DEFAULT 'simulation' NOT NULL,
	"recommendation_id" text,
	"episode_id" text,
	"venue_id" text NOT NULL,
	"account_id" text NOT NULL,
	"instrument_id" text NOT NULL,
	"side" text NOT NULL,
	"quantity" numeric(30, 12) NOT NULL,
	"limit_price" numeric(24, 10) NOT NULL,
	"currency" text NOT NULL,
	"notional_eur" numeric(28, 10) NOT NULL,
	"time_in_force" text NOT NULL,
	"canonical_hash" text NOT NULL,
	"state" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "exec_intent_simulation_only" CHECK ("exec_intent"."environment" = 'simulation')
);
--> statement-breakpoint
CREATE TABLE "exec_intent_event" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "exec_intent_event_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"intent_id" text NOT NULL,
	"from_state" text,
	"to_state" text NOT NULL,
	"detail" jsonb NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "exec_kill_switch_event" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "exec_kill_switch_event_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"state" text NOT NULL,
	"reason" text NOT NULL,
	"actor" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "exec_sim_fill" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "exec_sim_fill_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"intent_id" text NOT NULL,
	"filled_at" timestamp with time zone NOT NULL,
	"quantity" numeric(30, 12) NOT NULL,
	"price" numeric(24, 10) NOT NULL,
	"fees" numeric(28, 10) NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "exec_approval" ADD CONSTRAINT "exec_approval_intent_id_exec_intent_id_fk" FOREIGN KEY ("intent_id") REFERENCES "public"."exec_intent"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exec_intent_event" ADD CONSTRAINT "exec_intent_event_intent_id_exec_intent_id_fk" FOREIGN KEY ("intent_id") REFERENCES "public"."exec_intent"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exec_sim_fill" ADD CONSTRAINT "exec_sim_fill_intent_id_exec_intent_id_fk" FOREIGN KEY ("intent_id") REFERENCES "public"."exec_intent"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "exec_approval_intent_unique" ON "exec_approval" USING btree ("intent_id");--> statement-breakpoint
CREATE UNIQUE INDEX "exec_intent_canonical_hash_unique" ON "exec_intent" USING btree ("canonical_hash");--> statement-breakpoint
CREATE INDEX "exec_intent_state_idx" ON "exec_intent" USING btree ("state");--> statement-breakpoint
CREATE INDEX "exec_intent_event_intent_idx" ON "exec_intent_event" USING btree ("intent_id");--> statement-breakpoint
CREATE INDEX "exec_sim_fill_intent_idx" ON "exec_sim_fill" USING btree ("intent_id");--> statement-breakpoint
-- Intent history, approvals, kill-switch events and simulated fills are append-only.
DO $$
DECLARE
	append_only_table text;
BEGIN
	FOREACH append_only_table IN ARRAY ARRAY['exec_intent_event', 'exec_approval', 'exec_kill_switch_event', 'exec_sim_fill']
	LOOP
		EXECUTE format(
			'CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION "finance_os_forbid_ledger_mutation"()',
			append_only_table || '_append_only',
			append_only_table
		);
		EXECUTE format(
			'CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION "finance_os_forbid_ledger_truncate"()',
			append_only_table || '_no_truncate',
			append_only_table
		);
	END LOOP;
END;
$$;
