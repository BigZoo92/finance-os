CREATE TABLE "home_energy_daily_reading" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "home_energy_daily_reading_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"meter_key" text NOT NULL,
	"source" text NOT NULL,
	"day" date NOT NULL,
	"energy_wh" integer NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"fetched_at" timestamp with time zone NOT NULL,
	"first_fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "home_energy_daily_reading_energy_nonneg" CHECK ("home_energy_daily_reading"."energy_wh" >= 0),
	CONSTRAINT "home_energy_daily_reading_revision_pos" CHECK ("home_energy_daily_reading"."revision" >= 1)
);
--> statement-breakpoint
CREATE TABLE "home_energy_daily_revision" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "home_energy_daily_revision_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"meter_key" text NOT NULL,
	"source" text NOT NULL,
	"day" date NOT NULL,
	"revision" integer NOT NULL,
	"energy_wh" integer NOT NULL,
	"fetched_at" timestamp with time zone NOT NULL,
	"superseded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "home_energy_load_curve_interval" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "home_energy_load_curve_interval_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"meter_key" text NOT NULL,
	"source" text NOT NULL,
	"interval_start" timestamp with time zone NOT NULL,
	"interval_end" timestamp with time zone NOT NULL,
	"interval_minutes" smallint NOT NULL,
	"local_day" date NOT NULL,
	"average_power_w" integer NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"fetched_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "home_energy_load_curve_interval_order" CHECK ("home_energy_load_curve_interval"."interval_end" > "home_energy_load_curve_interval"."interval_start"),
	CONSTRAINT "home_energy_load_curve_interval_power_nonneg" CHECK ("home_energy_load_curve_interval"."average_power_w" >= 0)
);
--> statement-breakpoint
CREATE TABLE "home_energy_provider_state" (
	"provider" text PRIMARY KEY NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"configured" boolean DEFAULT false NOT NULL,
	"load_curve_enabled" boolean DEFAULT false NOT NULL,
	"meter_key" text,
	"consent_expires_at" timestamp with time zone,
	"backfill_completed_at" timestamp with time zone,
	"last_attempt_at" timestamp with time zone,
	"last_success_at" timestamp with time zone,
	"last_error_code" text,
	"last_error_at" timestamp with time zone,
	"latest_day" date,
	"manual_requested_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "home_energy_sync_run" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "home_energy_sync_run_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"provider" text NOT NULL,
	"trigger" text NOT NULL,
	"status" text NOT NULL,
	"request_id" text,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone NOT NULL,
	"range_start" date,
	"range_end" date,
	"request_count" integer DEFAULT 0 NOT NULL,
	"days_inserted" integer DEFAULT 0 NOT NULL,
	"days_corrected" integer DEFAULT 0 NOT NULL,
	"curve_intervals_upserted" integer DEFAULT 0 NOT NULL,
	"latest_day" date,
	"missing_recent_days" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"error_code" text,
	CONSTRAINT "home_energy_sync_run_status" CHECK ("home_energy_sync_run"."status" in ('succeeded', 'partial', 'failed', 'skipped'))
);
--> statement-breakpoint
CREATE TABLE "home_tariff_version" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "home_tariff_version_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"effective_from" date NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"label" text NOT NULL,
	"option" text NOT NULL,
	"subscribed_power_kva" smallint NOT NULL,
	"subscription_micro_eur_per_month" bigint NOT NULL,
	"base_price_micro_eur_per_kwh" integer,
	"peak_price_micro_eur_per_kwh" integer,
	"off_peak_price_micro_eur_per_kwh" integer,
	"off_peak_windows" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"fallback_off_peak_share_bp" integer DEFAULT 0 NOT NULL,
	"taxes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"superseded_at" timestamp with time zone,
	CONSTRAINT "home_tariff_version_option" CHECK ("home_tariff_version"."option" in ('base', 'hphc'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "home_energy_daily_reading_unique" ON "home_energy_daily_reading" USING btree ("meter_key","source","day");--> statement-breakpoint
CREATE INDEX "home_energy_daily_reading_day_idx" ON "home_energy_daily_reading" USING btree ("day");--> statement-breakpoint
CREATE UNIQUE INDEX "home_energy_daily_revision_unique" ON "home_energy_daily_revision" USING btree ("meter_key","source","day","revision");--> statement-breakpoint
CREATE UNIQUE INDEX "home_energy_load_curve_interval_unique" ON "home_energy_load_curve_interval" USING btree ("meter_key","source","interval_start");--> statement-breakpoint
CREATE INDEX "home_energy_load_curve_interval_day_idx" ON "home_energy_load_curve_interval" USING btree ("meter_key","local_day");--> statement-breakpoint
CREATE INDEX "home_energy_sync_run_provider_started_idx" ON "home_energy_sync_run" USING btree ("provider","started_at");--> statement-breakpoint
CREATE UNIQUE INDEX "home_tariff_version_unique" ON "home_tariff_version" USING btree ("effective_from","version");--> statement-breakpoint
CREATE UNIQUE INDEX "home_tariff_version_active_unique" ON "home_tariff_version" USING btree ("effective_from") WHERE "home_tariff_version"."superseded_at" is null;