CREATE TABLE "ingest_run" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "ingest_run_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"source" text NOT NULL,
	"kind" text NOT NULL,
	"request_id" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"status" text NOT NULL,
	"stats" jsonb,
	"error_code" text
);
--> statement-breakpoint
CREATE TABLE "ledger_account" (
	"id" text PRIMARY KEY NOT NULL,
	"wrapper" text NOT NULL,
	"display_name" text NOT NULL,
	"institution" text,
	"venue_id" text,
	"country" text,
	"currency" text NOT NULL,
	"opened_at" date,
	"closed_at" date,
	"source" text NOT NULL,
	"source_ref" text,
	"owner_declared" boolean DEFAULT false NOT NULL,
	"metadata" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ledger_corporate_action" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "ledger_corporate_action_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"instrument_id" text NOT NULL,
	"kind" text NOT NULL,
	"ex_date" date NOT NULL,
	"ratio" numeric(24, 12),
	"cash_amount" numeric(28, 10),
	"currency" text,
	"new_instrument_id" text,
	"source" text NOT NULL,
	"source_key" text NOT NULL,
	"available_at" timestamp with time zone NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ledger_fx_rate" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "ledger_fx_rate_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"base_currency" text NOT NULL,
	"quote_currency" text NOT NULL,
	"rate" numeric(24, 12) NOT NULL,
	"rate_date" date NOT NULL,
	"source" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"available_at" timestamp with time zone NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ledger_holding_line" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "ledger_holding_line_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"snapshot_id" integer NOT NULL,
	"instrument_id" text NOT NULL,
	"quantity" numeric(30, 12) NOT NULL,
	"cost_basis" numeric(28, 10),
	"cost_basis_currency" text,
	"market_value" numeric(28, 10),
	"market_value_currency" text,
	"unit_price" numeric(24, 10),
	"unit_price_currency" text
);
--> statement-breakpoint
CREATE TABLE "ledger_holding_snapshot" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "ledger_holding_snapshot_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"account_id" text NOT NULL,
	"observed_at" timestamp with time zone NOT NULL,
	"available_at" timestamp with time zone NOT NULL,
	"source" text NOT NULL,
	"is_complete" boolean NOT NULL,
	"includes_cash" boolean DEFAULT false NOT NULL,
	"line_count" integer NOT NULL,
	"content_hash" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"raw_artifact_sha256" text,
	"ingest_run_id" integer
);
--> statement-breakpoint
CREATE TABLE "ledger_instrument" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"currency" text,
	"isin" text,
	"issuer_lei" text,
	"country" text,
	"pea_eligible" boolean,
	"pea_eligibility_source" text,
	"metadata" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ledger_instrument_alias" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "ledger_instrument_alias_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"instrument_id" text NOT NULL,
	"scheme" text NOT NULL,
	"value" text NOT NULL,
	"valid_from" date,
	"valid_to" date,
	"source" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ledger_price" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "ledger_price_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"instrument_id" text NOT NULL,
	"price_type" text NOT NULL,
	"price_at" timestamp with time zone NOT NULL,
	"value" numeric(24, 10) NOT NULL,
	"currency" text NOT NULL,
	"source" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"available_at" timestamp with time zone NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"raw_artifact_sha256" text
);
--> statement-breakpoint
CREATE TABLE "ledger_transaction" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "ledger_transaction_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"source_key" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"supersedes_id" integer,
	"content_hash" text NOT NULL,
	"account_id" text NOT NULL,
	"instrument_id" text,
	"kind" text NOT NULL,
	"quantity" numeric(30, 12),
	"unit_price" numeric(24, 10),
	"gross_amount" numeric(28, 10),
	"fees" numeric(28, 10),
	"taxes" numeric(28, 10),
	"currency" text NOT NULL,
	"counter_instrument_id" text,
	"counter_quantity" numeric(30, 12),
	"occurred_at" timestamp with time zone NOT NULL,
	"settled_at" timestamp with time zone,
	"label" text,
	"category" text,
	"source" text NOT NULL,
	"external_id" text,
	"available_at" timestamp with time zone NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"raw_artifact_sha256" text,
	"ingest_run_id" integer,
	"is_void" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "raw_artifact" (
	"sha256" text PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"kind" text NOT NULL,
	"content_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"storage_uri" text NOT NULL,
	"retrieved_at" timestamp with time zone NOT NULL,
	"ingest_run_id" integer,
	"metadata" jsonb,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ledger_corporate_action" ADD CONSTRAINT "ledger_corporate_action_instrument_id_ledger_instrument_id_fk" FOREIGN KEY ("instrument_id") REFERENCES "public"."ledger_instrument"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_corporate_action" ADD CONSTRAINT "ledger_corporate_action_new_instrument_id_ledger_instrument_id_fk" FOREIGN KEY ("new_instrument_id") REFERENCES "public"."ledger_instrument"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_holding_line" ADD CONSTRAINT "ledger_holding_line_snapshot_id_ledger_holding_snapshot_id_fk" FOREIGN KEY ("snapshot_id") REFERENCES "public"."ledger_holding_snapshot"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_holding_line" ADD CONSTRAINT "ledger_holding_line_instrument_id_ledger_instrument_id_fk" FOREIGN KEY ("instrument_id") REFERENCES "public"."ledger_instrument"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_holding_snapshot" ADD CONSTRAINT "ledger_holding_snapshot_account_id_ledger_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."ledger_account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_holding_snapshot" ADD CONSTRAINT "ledger_holding_snapshot_raw_artifact_sha256_raw_artifact_sha256_fk" FOREIGN KEY ("raw_artifact_sha256") REFERENCES "public"."raw_artifact"("sha256") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_holding_snapshot" ADD CONSTRAINT "ledger_holding_snapshot_ingest_run_id_ingest_run_id_fk" FOREIGN KEY ("ingest_run_id") REFERENCES "public"."ingest_run"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_instrument_alias" ADD CONSTRAINT "ledger_instrument_alias_instrument_id_ledger_instrument_id_fk" FOREIGN KEY ("instrument_id") REFERENCES "public"."ledger_instrument"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_price" ADD CONSTRAINT "ledger_price_instrument_id_ledger_instrument_id_fk" FOREIGN KEY ("instrument_id") REFERENCES "public"."ledger_instrument"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_price" ADD CONSTRAINT "ledger_price_raw_artifact_sha256_raw_artifact_sha256_fk" FOREIGN KEY ("raw_artifact_sha256") REFERENCES "public"."raw_artifact"("sha256") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_transaction" ADD CONSTRAINT "ledger_transaction_account_id_ledger_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."ledger_account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_transaction" ADD CONSTRAINT "ledger_transaction_instrument_id_ledger_instrument_id_fk" FOREIGN KEY ("instrument_id") REFERENCES "public"."ledger_instrument"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_transaction" ADD CONSTRAINT "ledger_transaction_counter_instrument_id_ledger_instrument_id_fk" FOREIGN KEY ("counter_instrument_id") REFERENCES "public"."ledger_instrument"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_transaction" ADD CONSTRAINT "ledger_transaction_raw_artifact_sha256_raw_artifact_sha256_fk" FOREIGN KEY ("raw_artifact_sha256") REFERENCES "public"."raw_artifact"("sha256") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_transaction" ADD CONSTRAINT "ledger_transaction_ingest_run_id_ingest_run_id_fk" FOREIGN KEY ("ingest_run_id") REFERENCES "public"."ingest_run"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "raw_artifact" ADD CONSTRAINT "raw_artifact_ingest_run_id_ingest_run_id_fk" FOREIGN KEY ("ingest_run_id") REFERENCES "public"."ingest_run"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ingest_run_source_started_idx" ON "ingest_run" USING btree ("source","started_at");--> statement-breakpoint
CREATE INDEX "ingest_run_status_idx" ON "ingest_run" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_account_source_ref_unique" ON "ledger_account" USING btree ("source","source_ref") WHERE "ledger_account"."source_ref" is not null;--> statement-breakpoint
CREATE INDEX "ledger_account_wrapper_idx" ON "ledger_account" USING btree ("wrapper");--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_corporate_action_source_key_unique" ON "ledger_corporate_action" USING btree ("source_key");--> statement-breakpoint
CREATE INDEX "ledger_corporate_action_instrument_idx" ON "ledger_corporate_action" USING btree ("instrument_id","ex_date");--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_fx_rate_unique" ON "ledger_fx_rate" USING btree ("base_currency","quote_currency","rate_date","source","version");--> statement-breakpoint
CREATE INDEX "ledger_fx_rate_lookup_idx" ON "ledger_fx_rate" USING btree ("base_currency","quote_currency","rate_date");--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_holding_line_unique" ON "ledger_holding_line" USING btree ("snapshot_id","instrument_id");--> statement-breakpoint
CREATE INDEX "ledger_holding_line_instrument_idx" ON "ledger_holding_line" USING btree ("instrument_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_holding_snapshot_unique" ON "ledger_holding_snapshot" USING btree ("account_id","source","observed_at","content_hash");--> statement-breakpoint
CREATE INDEX "ledger_holding_snapshot_account_observed_idx" ON "ledger_holding_snapshot" USING btree ("account_id","observed_at");--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_instrument_isin_unique" ON "ledger_instrument" USING btree ("isin") WHERE "ledger_instrument"."isin" is not null;--> statement-breakpoint
CREATE INDEX "ledger_instrument_kind_idx" ON "ledger_instrument" USING btree ("kind");--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_instrument_alias_unique" ON "ledger_instrument_alias" USING btree ("scheme","value","instrument_id","valid_from");--> statement-breakpoint
CREATE INDEX "ledger_instrument_alias_lookup_idx" ON "ledger_instrument_alias" USING btree ("scheme","value");--> statement-breakpoint
CREATE INDEX "ledger_instrument_alias_instrument_idx" ON "ledger_instrument_alias" USING btree ("instrument_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_price_unique" ON "ledger_price" USING btree ("instrument_id","price_type","price_at","source","version");--> statement-breakpoint
CREATE INDEX "ledger_price_instrument_at_idx" ON "ledger_price" USING btree ("instrument_id","price_at");--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_transaction_source_key_version_unique" ON "ledger_transaction" USING btree ("source_key","version");--> statement-breakpoint
CREATE INDEX "ledger_transaction_account_occurred_idx" ON "ledger_transaction" USING btree ("account_id","occurred_at");--> statement-breakpoint
CREATE INDEX "ledger_transaction_instrument_occurred_idx" ON "ledger_transaction" USING btree ("instrument_id","occurred_at");--> statement-breakpoint
CREATE INDEX "ledger_transaction_recorded_idx" ON "ledger_transaction" USING btree ("recorded_at");--> statement-breakpoint
CREATE INDEX "raw_artifact_provider_kind_idx" ON "raw_artifact" USING btree ("provider","kind","retrieved_at");--> statement-breakpoint
-- Append-only enforcement for point-in-time facts. A correction is a new row
-- with a higher version. Operators can lift the guard inside one transaction
-- only, for audited maintenance: SET LOCAL finance_os.allow_ledger_mutation = 'on'.
CREATE OR REPLACE FUNCTION "finance_os_forbid_ledger_mutation"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
	IF current_setting('finance_os.allow_ledger_mutation', true) = 'on' THEN
		IF TG_OP = 'DELETE' THEN
			RETURN OLD;
		END IF;
		RETURN NEW;
	END IF;
	RAISE EXCEPTION 'append-only table %: % is not allowed', TG_TABLE_NAME, TG_OP
		USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "finance_os_forbid_ledger_truncate"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
	IF current_setting('finance_os.allow_ledger_mutation', true) = 'on' THEN
		RETURN NULL;
	END IF;
	RAISE EXCEPTION 'append-only table %: TRUNCATE is not allowed', TG_TABLE_NAME
		USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
DO $$
DECLARE
	append_only_table text;
BEGIN
	FOREACH append_only_table IN ARRAY ARRAY[
		'raw_artifact',
		'ledger_instrument_alias',
		'ledger_transaction',
		'ledger_holding_snapshot',
		'ledger_holding_line',
		'ledger_price',
		'ledger_corporate_action',
		'ledger_fx_rate'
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
