CREATE TABLE "decision_episode" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"trigger" jsonb NOT NULL,
	"decided_at" timestamp with time zone NOT NULL,
	"knowledge_watermark" timestamp with time zone NOT NULL,
	"engine_version" text NOT NULL,
	"code_commit" text,
	"policy_version_id" integer,
	"household_profile_version_id" integer,
	"rules" jsonb NOT NULL,
	"graph_snapshot_id" text,
	"inputs" jsonb NOT NULL,
	"candidates" jsonb NOT NULL,
	"decision" jsonb NOT NULL,
	"risk_gate" jsonb NOT NULL,
	"graph_results" jsonb,
	"data_quality" jsonb NOT NULL,
	"prev_hash" text,
	"hash" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "decision_narrative" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "decision_narrative_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"episode_id" text NOT NULL,
	"locale" text NOT NULL,
	"text" text NOT NULL,
	"producer" text NOT NULL,
	"model" text,
	"prompt_hash" text,
	"numbers_verified" boolean NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "decision_recommendation" (
	"id" text PRIMARY KEY NOT NULL,
	"episode_id" text NOT NULL,
	"book" text NOT NULL,
	"action" text NOT NULL,
	"wrapper" text,
	"account_id" text,
	"instrument_id" text,
	"amount_eur" numeric(28, 10),
	"priority" integer NOT NULL,
	"payload" jsonb NOT NULL,
	"review_at" date,
	"expires_at" timestamp with time zone,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "flash_event" (
	"id" text PRIMARY KEY NOT NULL,
	"episode_id" text,
	"flash_class" text NOT NULL,
	"dedupe_key" text NOT NULL,
	"severity" text NOT NULL,
	"state" text NOT NULL,
	"suppression_reason" text,
	"payload" jsonb NOT NULL,
	"deadline" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "flash_event_transition" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "flash_event_transition_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"flash_id" text NOT NULL,
	"from_state" text,
	"to_state" text NOT NULL,
	"reason" text,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "household_profile_version" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "household_profile_version_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"effective_from" date NOT NULL,
	"essential_monthly_spend" numeric(28, 10),
	"monthly_net_income" numeric(28, 10),
	"income_stability" text,
	"buffer_months_override" numeric(5, 2),
	"risk_tolerance" text,
	"max_drawdown_tolerance" numeric(6, 4),
	"marginal_tax_rate" numeric(6, 4),
	"tax_parts" numeric(4, 2),
	"lep_eligible" boolean,
	"notes" text,
	"declared_by" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "job_queue" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "job_queue_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"queue" text NOT NULL,
	"payload" jsonb NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"run_at" timestamp with time zone DEFAULT now() NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"max_attempts" integer DEFAULT 5 NOT NULL,
	"locked_by" text,
	"locked_until" timestamp with time zone,
	"idempotency_key" text,
	"last_error_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "notification_outbox" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "notification_outbox_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"channel" text NOT NULL,
	"privacy_level" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"payload" jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_error_code" text,
	"provider_message_id" text,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "owner_response" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "owner_response_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"recommendation_id" text NOT NULL,
	"response" text NOT NULL,
	"executed_at" timestamp with time zone,
	"quantity" numeric(30, 12),
	"unit_price" numeric(24, 10),
	"amount_eur" numeric(28, 10),
	"reason_code" text,
	"note" text,
	"source" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "policy_version" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "policy_version_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"effective_from" date NOT NULL,
	"definition" jsonb NOT NULL,
	"rationale" text NOT NULL,
	"approved_by" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reg_register_check" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "reg_register_check_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"register" text NOT NULL,
	"checked_at" timestamp with time zone NOT NULL,
	"status" text NOT NULL,
	"snapshot_id" integer,
	"error_code" text,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reg_register_entry" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "reg_register_entry_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"snapshot_id" integer NOT NULL,
	"entity_name" text NOT NULL,
	"entity_name_normalized" text NOT NULL,
	"lei" text,
	"national_id" text,
	"country" text,
	"status" text,
	"services" jsonb,
	"token_name" text,
	"token_symbol" text,
	"raw" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reg_register_snapshot" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "reg_register_snapshot_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"register" text NOT NULL,
	"source_url" text NOT NULL,
	"retrieved_at" timestamp with time zone NOT NULL,
	"available_at" timestamp with time zone NOT NULL,
	"content_hash" text NOT NULL,
	"entry_count" integer NOT NULL,
	"parse_errors" jsonb,
	"raw_artifact_sha256" text,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reg_rule" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "reg_rule_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"rule_key" text NOT NULL,
	"version" integer NOT NULL,
	"jurisdiction" text NOT NULL,
	"domain" text NOT NULL,
	"value" jsonb NOT NULL,
	"applicability" jsonb,
	"valid_from" date NOT NULL,
	"valid_to" date,
	"time_axis" text NOT NULL,
	"adopted_at" date,
	"effective_at" date,
	"status" text NOT NULL,
	"stage" text,
	"probability" numeric(5, 4),
	"source_url" text NOT NULL,
	"verbatim_quote" text,
	"published_at" date,
	"retrieved_at" timestamp with time zone NOT NULL,
	"verified_at" timestamp with time zone NOT NULL,
	"ttl_days" integer NOT NULL,
	"approved_by" text NOT NULL,
	"content_hash" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "state_change_event" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "state_change_event_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"kind" text NOT NULL,
	"subject_type" text NOT NULL,
	"subject_id" text NOT NULL,
	"before" jsonb,
	"after" jsonb NOT NULL,
	"detected_at" timestamp with time zone NOT NULL,
	"source_ref" text NOT NULL,
	"detector" text NOT NULL,
	"affected" jsonb NOT NULL,
	"dedupe_key" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"resolved_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "venue" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"country" text,
	"lei" text,
	"register_matchers" jsonb NOT NULL,
	"requires_crypto_authorization" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "decision_episode" ADD CONSTRAINT "decision_episode_policy_version_id_policy_version_id_fk" FOREIGN KEY ("policy_version_id") REFERENCES "public"."policy_version"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "decision_episode" ADD CONSTRAINT "decision_episode_household_profile_version_id_household_profile_version_id_fk" FOREIGN KEY ("household_profile_version_id") REFERENCES "public"."household_profile_version"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "decision_narrative" ADD CONSTRAINT "decision_narrative_episode_id_decision_episode_id_fk" FOREIGN KEY ("episode_id") REFERENCES "public"."decision_episode"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "decision_recommendation" ADD CONSTRAINT "decision_recommendation_episode_id_decision_episode_id_fk" FOREIGN KEY ("episode_id") REFERENCES "public"."decision_episode"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "decision_recommendation" ADD CONSTRAINT "decision_recommendation_account_id_ledger_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."ledger_account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "decision_recommendation" ADD CONSTRAINT "decision_recommendation_instrument_id_ledger_instrument_id_fk" FOREIGN KEY ("instrument_id") REFERENCES "public"."ledger_instrument"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flash_event" ADD CONSTRAINT "flash_event_episode_id_decision_episode_id_fk" FOREIGN KEY ("episode_id") REFERENCES "public"."decision_episode"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flash_event_transition" ADD CONSTRAINT "flash_event_transition_flash_id_flash_event_id_fk" FOREIGN KEY ("flash_id") REFERENCES "public"."flash_event"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "owner_response" ADD CONSTRAINT "owner_response_recommendation_id_decision_recommendation_id_fk" FOREIGN KEY ("recommendation_id") REFERENCES "public"."decision_recommendation"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reg_register_check" ADD CONSTRAINT "reg_register_check_snapshot_id_reg_register_snapshot_id_fk" FOREIGN KEY ("snapshot_id") REFERENCES "public"."reg_register_snapshot"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reg_register_entry" ADD CONSTRAINT "reg_register_entry_snapshot_id_reg_register_snapshot_id_fk" FOREIGN KEY ("snapshot_id") REFERENCES "public"."reg_register_snapshot"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reg_register_snapshot" ADD CONSTRAINT "reg_register_snapshot_raw_artifact_sha256_raw_artifact_sha256_fk" FOREIGN KEY ("raw_artifact_sha256") REFERENCES "public"."raw_artifact"("sha256") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "decision_episode_hash_unique" ON "decision_episode" USING btree ("hash");--> statement-breakpoint
CREATE INDEX "decision_episode_decided_idx" ON "decision_episode" USING btree ("decided_at");--> statement-breakpoint
CREATE INDEX "decision_episode_kind_idx" ON "decision_episode" USING btree ("kind","decided_at");--> statement-breakpoint
CREATE INDEX "decision_narrative_episode_idx" ON "decision_narrative" USING btree ("episode_id");--> statement-breakpoint
CREATE INDEX "decision_recommendation_episode_idx" ON "decision_recommendation" USING btree ("episode_id");--> statement-breakpoint
CREATE INDEX "decision_recommendation_account_idx" ON "decision_recommendation" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "flash_event_dedupe_idx" ON "flash_event" USING btree ("dedupe_key","created_at");--> statement-breakpoint
CREATE INDEX "flash_event_state_idx" ON "flash_event" USING btree ("state","created_at");--> statement-breakpoint
CREATE INDEX "flash_event_transition_flash_idx" ON "flash_event_transition" USING btree ("flash_id");--> statement-breakpoint
CREATE INDEX "household_profile_version_effective_idx" ON "household_profile_version" USING btree ("effective_from");--> statement-breakpoint
CREATE UNIQUE INDEX "job_queue_idempotency_unique" ON "job_queue" USING btree ("queue","idempotency_key") WHERE "job_queue"."idempotency_key" is not null;--> statement-breakpoint
CREATE INDEX "job_queue_due_idx" ON "job_queue" USING btree ("queue","status","run_at") WHERE "job_queue"."status" in ('queued', 'failed');--> statement-breakpoint
CREATE UNIQUE INDEX "notification_outbox_idempotency_unique" ON "notification_outbox" USING btree ("idempotency_key");--> statement-breakpoint
CREATE INDEX "notification_outbox_due_idx" ON "notification_outbox" USING btree ("status","next_attempt_at") WHERE "notification_outbox"."status" in ('pending', 'failed');--> statement-breakpoint
CREATE INDEX "owner_response_recommendation_idx" ON "owner_response" USING btree ("recommendation_id");--> statement-breakpoint
CREATE INDEX "policy_version_effective_idx" ON "policy_version" USING btree ("effective_from");--> statement-breakpoint
CREATE INDEX "reg_register_check_register_idx" ON "reg_register_check" USING btree ("register","checked_at");--> statement-breakpoint
CREATE INDEX "reg_register_entry_snapshot_idx" ON "reg_register_entry" USING btree ("snapshot_id");--> statement-breakpoint
CREATE INDEX "reg_register_entry_name_idx" ON "reg_register_entry" USING btree ("entity_name_normalized");--> statement-breakpoint
CREATE INDEX "reg_register_entry_lei_idx" ON "reg_register_entry" USING btree ("lei");--> statement-breakpoint
CREATE INDEX "reg_register_entry_token_idx" ON "reg_register_entry" USING btree ("token_symbol");--> statement-breakpoint
CREATE UNIQUE INDEX "reg_register_snapshot_content_unique" ON "reg_register_snapshot" USING btree ("register","content_hash");--> statement-breakpoint
CREATE INDEX "reg_register_snapshot_register_retrieved_idx" ON "reg_register_snapshot" USING btree ("register","retrieved_at");--> statement-breakpoint
CREATE UNIQUE INDEX "reg_rule_key_version_unique" ON "reg_rule" USING btree ("rule_key","version");--> statement-breakpoint
CREATE INDEX "reg_rule_key_valid_idx" ON "reg_rule" USING btree ("rule_key","valid_from");--> statement-breakpoint
CREATE UNIQUE INDEX "state_change_event_dedupe_unique" ON "state_change_event" USING btree ("dedupe_key");--> statement-breakpoint
CREATE INDEX "state_change_event_status_idx" ON "state_change_event" USING btree ("status","detected_at");--> statement-breakpoint
-- Append-only decision layer: rules, register snapshots, profile and policy
-- versions, decision episodes, recommendations, narratives, owner responses
-- and Flash transitions (same guard as migration 0039).
DO $$
DECLARE
	append_only_table text;
BEGIN
	FOREACH append_only_table IN ARRAY ARRAY[
		'reg_rule',
		'reg_register_snapshot',
		'reg_register_entry',
		'reg_register_check',
		'household_profile_version',
		'policy_version',
		'decision_episode',
		'decision_recommendation',
		'decision_narrative',
		'owner_response',
		'flash_event_transition'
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
