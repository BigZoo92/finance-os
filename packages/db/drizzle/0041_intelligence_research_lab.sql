CREATE TABLE "forecast" (
	"id" text PRIMARY KEY NOT NULL,
	"family" text NOT NULL,
	"target" jsonb NOT NULL,
	"horizon_days" integer NOT NULL,
	"issued_at" timestamp with time zone NOT NULL,
	"knowledge_watermark" timestamp with time zone NOT NULL,
	"resolves_at" timestamp with time zone NOT NULL,
	"distribution" jsonb NOT NULL,
	"baseline_forecast_id" text,
	"model_id" text NOT NULL,
	"model_version" text NOT NULL,
	"resolution_rule" jsonb NOT NULL,
	"status" text NOT NULL,
	"abstention_code" text,
	"is_canary" boolean DEFAULT false NOT NULL,
	"hash" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "forecast_resolution" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "forecast_resolution_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"forecast_id" text NOT NULL,
	"resolved_at" timestamp with time zone NOT NULL,
	"outcome" jsonb NOT NULL,
	"scores" jsonb NOT NULL,
	"resolver_version" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "lab_hypothesis" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "lab_hypothesis_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"hypothesis_id" text NOT NULL,
	"version" integer NOT NULL,
	"title" text NOT NULL,
	"statement" text NOT NULL,
	"falsification" text NOT NULL,
	"horizon_days" integer NOT NULL,
	"origin" text NOT NULL,
	"status" text NOT NULL,
	"evidence" jsonb NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "lab_opportunity" (
	"id" text PRIMARY KEY NOT NULL,
	"detected_at" timestamp with time zone NOT NULL,
	"knowledge_watermark" timestamp with time zone NOT NULL,
	"scanner" text NOT NULL,
	"subject" jsonb NOT NULL,
	"rationale" jsonb NOT NULL,
	"disposition" text NOT NULL,
	"forecast_ids" jsonb NOT NULL,
	"thesis_id" text,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "lab_thesis" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "lab_thesis_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"thesis_id" text NOT NULL,
	"version" integer NOT NULL,
	"book" text NOT NULL,
	"subject" jsonb NOT NULL,
	"claim" text NOT NULL,
	"assumptions" jsonb NOT NULL,
	"invalidation" jsonb NOT NULL,
	"catalysts" jsonb NOT NULL,
	"evidence_for" jsonb NOT NULL,
	"evidence_against" jsonb NOT NULL,
	"status" text NOT NULL,
	"review_by" date NOT NULL,
	"origin" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "model_registry" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "model_registry_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"model_id" text NOT NULL,
	"version" text NOT NULL,
	"family" text NOT NULL,
	"kind" text NOT NULL,
	"hypothesis" text NOT NULL,
	"pre_registration" jsonb NOT NULL,
	"artifact_hash" text,
	"code_commit" text,
	"registered_at" timestamp with time zone NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "model_status_event" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "model_status_event_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"model_id" text NOT NULL,
	"version" text NOT NULL,
	"from_status" text,
	"to_status" text NOT NULL,
	"evidence" jsonb NOT NULL,
	"reason" text NOT NULL,
	"decided_at" timestamp with time zone NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "trial_registry" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "trial_registry_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"model_id" text NOT NULL,
	"version" text,
	"kind" text NOT NULL,
	"parameters" jsonb NOT NULL,
	"data_window" jsonb NOT NULL,
	"metrics" jsonb NOT NULL,
	"sealed_holdout" boolean DEFAULT false NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "forecast_resolution" ADD CONSTRAINT "forecast_resolution_forecast_id_forecast_id_fk" FOREIGN KEY ("forecast_id") REFERENCES "public"."forecast"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "forecast_family_issued_idx" ON "forecast" USING btree ("family","issued_at");--> statement-breakpoint
CREATE INDEX "forecast_model_idx" ON "forecast" USING btree ("model_id","model_version");--> statement-breakpoint
CREATE INDEX "forecast_resolves_idx" ON "forecast" USING btree ("resolves_at");--> statement-breakpoint
CREATE UNIQUE INDEX "forecast_resolution_forecast_unique" ON "forecast_resolution" USING btree ("forecast_id");--> statement-breakpoint
CREATE UNIQUE INDEX "lab_hypothesis_version_unique" ON "lab_hypothesis" USING btree ("hypothesis_id","version");--> statement-breakpoint
CREATE INDEX "lab_opportunity_detected_idx" ON "lab_opportunity" USING btree ("detected_at");--> statement-breakpoint
CREATE UNIQUE INDEX "lab_thesis_version_unique" ON "lab_thesis" USING btree ("thesis_id","version");--> statement-breakpoint
CREATE INDEX "lab_thesis_status_idx" ON "lab_thesis" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "model_registry_model_version_unique" ON "model_registry" USING btree ("model_id","version");--> statement-breakpoint
CREATE INDEX "model_status_event_model_idx" ON "model_status_event" USING btree ("model_id","version","decided_at");--> statement-breakpoint
CREATE INDEX "trial_registry_model_idx" ON "trial_registry" USING btree ("model_id","started_at");--> statement-breakpoint
-- Research and evaluation records are append-only (same guard as 0039).
DO $$
DECLARE
	append_only_table text;
BEGIN
	FOREACH append_only_table IN ARRAY ARRAY[
		'forecast',
		'forecast_resolution',
		'model_registry',
		'model_status_event',
		'trial_registry',
		'lab_hypothesis',
		'lab_thesis',
		'lab_opportunity'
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
