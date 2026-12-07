CREATE TABLE "exec_paper_authorization" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "exec_paper_authorization_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"document" jsonb NOT NULL,
	"signature" text NOT NULL,
	"digest" text NOT NULL,
	"nonce" text NOT NULL,
	"account_id" text NOT NULL,
	"valid_from" timestamp with time zone NOT NULL,
	"valid_to" timestamp with time zone NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "exec_paper_authorization_event" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "exec_paper_authorization_event_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"nonce" text NOT NULL,
	"kind" text NOT NULL,
	"reason" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "exec_paper_authorization_use" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "exec_paper_authorization_use_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"nonce" text NOT NULL,
	"intent_hash" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "counterfactual_run" (
	"id" text PRIMARY KEY NOT NULL,
	"arm" text NOT NULL,
	"from_date" date NOT NULL,
	"to_date" date NOT NULL,
	"knowledge_cutoff" timestamp with time zone NOT NULL,
	"parameters" jsonb NOT NULL,
	"valuations" jsonb NOT NULL,
	"metrics" jsonb NOT NULL,
	"flags" jsonb NOT NULL,
	"code_version" text NOT NULL,
	"computed_at" timestamp with time zone NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "experiment_registration" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "experiment_registration_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"model_id" text NOT NULL,
	"model_version" text NOT NULL,
	"kind" text NOT NULL,
	"preregistration" jsonb NOT NULL,
	"hash" text NOT NULL,
	"registered_at" timestamp with time zone NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "experiment_verdict" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "experiment_verdict_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"registration_hash" text NOT NULL,
	"evaluated_at" timestamp with time zone NOT NULL,
	"verdict" text NOT NULL,
	"checks" jsonb NOT NULL,
	"evidence" jsonb NOT NULL,
	"evidence_kind" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "regime_state" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "regime_state_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"as_of" date NOT NULL,
	"knowledge_cutoff" timestamp with time zone NOT NULL,
	"model_version" text NOT NULL,
	"most_likely" text NOT NULL,
	"out_of_distribution" integer NOT NULL,
	"state" jsonb NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shadow_decision" (
	"id" text PRIMARY KEY NOT NULL,
	"episode_id" text NOT NULL,
	"candidate_id" text NOT NULL,
	"resource" text NOT NULL,
	"kind" text NOT NULL,
	"origin" text NOT NULL,
	"reason" text NOT NULL,
	"delta_ce_eur" numeric(20, 4),
	"primitives" jsonb NOT NULL,
	"metrics" jsonb NOT NULL,
	"decided_at" timestamp with time zone NOT NULL,
	"knowledge_cutoff" timestamp with time zone NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shadow_decision_outcome" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "shadow_decision_outcome_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"shadow_decision_id" text NOT NULL,
	"horizon" text NOT NULL,
	"evaluated_at" timestamp with time zone NOT NULL,
	"outcome" jsonb NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "exec_intent" DROP CONSTRAINT "exec_intent_simulation_only";--> statement-breakpoint
ALTER TABLE "exec_intent" ADD COLUMN "client_order_id" text;--> statement-breakpoint
ALTER TABLE "exec_intent" ADD COLUMN "broker_order_id" text;--> statement-breakpoint
ALTER TABLE "shadow_decision" ADD CONSTRAINT "shadow_decision_episode_id_decision_episode_id_fk" FOREIGN KEY ("episode_id") REFERENCES "public"."decision_episode"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shadow_decision_outcome" ADD CONSTRAINT "shadow_decision_outcome_shadow_decision_id_shadow_decision_id_fk" FOREIGN KEY ("shadow_decision_id") REFERENCES "public"."shadow_decision"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "exec_paper_authorization_digest_unique" ON "exec_paper_authorization" USING btree ("digest");--> statement-breakpoint
CREATE UNIQUE INDEX "exec_paper_authorization_nonce_unique" ON "exec_paper_authorization" USING btree ("nonce");--> statement-breakpoint
CREATE INDEX "exec_paper_authorization_event_nonce_idx" ON "exec_paper_authorization_event" USING btree ("nonce");--> statement-breakpoint
CREATE UNIQUE INDEX "exec_paper_authorization_use_unique" ON "exec_paper_authorization_use" USING btree ("nonce","intent_hash");--> statement-breakpoint
CREATE INDEX "counterfactual_run_arm_idx" ON "counterfactual_run" USING btree ("arm","computed_at");--> statement-breakpoint
CREATE UNIQUE INDEX "experiment_registration_hash_unique" ON "experiment_registration" USING btree ("hash");--> statement-breakpoint
CREATE INDEX "experiment_registration_model_idx" ON "experiment_registration" USING btree ("model_id","model_version");--> statement-breakpoint
CREATE INDEX "experiment_verdict_registration_idx" ON "experiment_verdict" USING btree ("registration_hash","evaluated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "regime_state_unique" ON "regime_state" USING btree ("as_of","model_version","knowledge_cutoff");--> statement-breakpoint
CREATE INDEX "regime_state_cutoff_idx" ON "regime_state" USING btree ("knowledge_cutoff");--> statement-breakpoint
CREATE INDEX "shadow_decision_episode_idx" ON "shadow_decision" USING btree ("episode_id");--> statement-breakpoint
CREATE INDEX "shadow_decision_decided_idx" ON "shadow_decision" USING btree ("decided_at");--> statement-breakpoint
CREATE UNIQUE INDEX "shadow_decision_outcome_unique" ON "shadow_decision_outcome" USING btree ("shadow_decision_id","horizon");--> statement-breakpoint
ALTER TABLE "exec_intent" ADD CONSTRAINT "exec_intent_no_live" CHECK ("exec_intent"."environment" in ('simulation', 'paper'));--> statement-breakpoint
DO $$
DECLARE
	append_only_table text;
BEGIN
	FOREACH append_only_table IN ARRAY ARRAY[
		'experiment_registration', 'experiment_verdict', 'regime_state', 'shadow_decision',
		'shadow_decision_outcome', 'counterfactual_run', 'exec_paper_authorization',
		'exec_paper_authorization_event', 'exec_paper_authorization_use'
	]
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
