CREATE TABLE "market_bar_daily" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "market_bar_daily_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"instrument_id" text NOT NULL,
	"session" date NOT NULL,
	"open" numeric(24, 10),
	"high" numeric(24, 10),
	"low" numeric(24, 10),
	"close" numeric(24, 10) NOT NULL,
	"volume" numeric(30, 4),
	"currency" text NOT NULL,
	"price_basis" text NOT NULL,
	"source" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"content_hash" text NOT NULL,
	"available_at" timestamp with time zone NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"raw_artifact_sha256" text,
	"ingest_run_id" integer
);
--> statement-breakpoint
CREATE TABLE "market_fund_composition" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "market_fund_composition_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"fund_instrument_id" text NOT NULL,
	"as_of" date NOT NULL,
	"holdings" jsonb NOT NULL,
	"holding_count" integer NOT NULL,
	"source" text NOT NULL,
	"content_hash" text NOT NULL,
	"available_at" timestamp with time zone NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"raw_artifact_sha256" text
);
--> statement-breakpoint
CREATE TABLE "market_instrument_profile" (
	"instrument_id" text PRIMARY KEY NOT NULL,
	"market_kind" text NOT NULL,
	"asset_class" text NOT NULL,
	"calendar" text NOT NULL,
	"distribution" text NOT NULL,
	"is_broad_index" boolean DEFAULT false NOT NULL,
	"tradable" boolean NOT NULL,
	"listed_from" date,
	"provider_symbols" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "market_series" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"unit" text NOT NULL,
	"frequency" text NOT NULL,
	"source" text NOT NULL,
	"source_ref" text NOT NULL,
	"publication_rule" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "market_series_observation" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "market_series_observation_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"series_id" text NOT NULL,
	"period" date NOT NULL,
	"value" numeric(24, 10) NOT NULL,
	"vintage_quality" text NOT NULL,
	"source" text NOT NULL,
	"content_hash" text NOT NULL,
	"available_at" timestamp with time zone NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"raw_artifact_sha256" text,
	"ingest_run_id" integer
);
--> statement-breakpoint
ALTER TABLE "market_bar_daily" ADD CONSTRAINT "market_bar_daily_instrument_id_ledger_instrument_id_fk" FOREIGN KEY ("instrument_id") REFERENCES "public"."ledger_instrument"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "market_bar_daily" ADD CONSTRAINT "market_bar_daily_raw_artifact_sha256_raw_artifact_sha256_fk" FOREIGN KEY ("raw_artifact_sha256") REFERENCES "public"."raw_artifact"("sha256") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "market_bar_daily" ADD CONSTRAINT "market_bar_daily_ingest_run_id_ingest_run_id_fk" FOREIGN KEY ("ingest_run_id") REFERENCES "public"."ingest_run"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "market_fund_composition" ADD CONSTRAINT "market_fund_composition_fund_instrument_id_ledger_instrument_id_fk" FOREIGN KEY ("fund_instrument_id") REFERENCES "public"."ledger_instrument"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "market_fund_composition" ADD CONSTRAINT "market_fund_composition_raw_artifact_sha256_raw_artifact_sha256_fk" FOREIGN KEY ("raw_artifact_sha256") REFERENCES "public"."raw_artifact"("sha256") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "market_instrument_profile" ADD CONSTRAINT "market_instrument_profile_instrument_id_ledger_instrument_id_fk" FOREIGN KEY ("instrument_id") REFERENCES "public"."ledger_instrument"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "market_series_observation" ADD CONSTRAINT "market_series_observation_series_id_market_series_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."market_series"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "market_series_observation" ADD CONSTRAINT "market_series_observation_raw_artifact_sha256_raw_artifact_sha256_fk" FOREIGN KEY ("raw_artifact_sha256") REFERENCES "public"."raw_artifact"("sha256") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "market_series_observation" ADD CONSTRAINT "market_series_observation_ingest_run_id_ingest_run_id_fk" FOREIGN KEY ("ingest_run_id") REFERENCES "public"."ingest_run"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "market_bar_daily_unique" ON "market_bar_daily" USING btree ("instrument_id","session","source","version");--> statement-breakpoint
CREATE INDEX "market_bar_daily_instrument_session_idx" ON "market_bar_daily" USING btree ("instrument_id","session");--> statement-breakpoint
CREATE INDEX "market_bar_daily_recorded_idx" ON "market_bar_daily" USING btree ("recorded_at");--> statement-breakpoint
CREATE UNIQUE INDEX "market_fund_composition_unique" ON "market_fund_composition" USING btree ("fund_instrument_id","as_of","source","content_hash");--> statement-breakpoint
CREATE INDEX "market_fund_composition_lookup_idx" ON "market_fund_composition" USING btree ("fund_instrument_id","as_of");--> statement-breakpoint
CREATE UNIQUE INDEX "market_series_observation_unique" ON "market_series_observation" USING btree ("series_id","period","source","content_hash");--> statement-breakpoint
CREATE INDEX "market_series_observation_lookup_idx" ON "market_series_observation" USING btree ("series_id","period");--> statement-breakpoint
ALTER TABLE "market_bar_daily" ADD CONSTRAINT "market_bar_daily_price_basis_check" CHECK ("price_basis" IN ('raw', 'split_adjusted'));--> statement-breakpoint
ALTER TABLE "market_series_observation" ADD CONSTRAINT "market_series_observation_vintage_check" CHECK ("vintage_quality" IN ('true_vintage', 'assumed_lag', 'first_seen'));--> statement-breakpoint
-- Market facts are append-only (same guard as 0039): a correction is a new
-- version, a revision a new observation with a later available_at.
DO $$
DECLARE
	append_only_table text;
BEGIN
	FOREACH append_only_table IN ARRAY ARRAY['market_bar_daily', 'market_series_observation', 'market_fund_composition']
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
