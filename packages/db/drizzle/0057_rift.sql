CREATE TABLE "rift_account" (
	"puuid" text PRIMARY KEY NOT NULL,
	"game_name" text NOT NULL,
	"tag_line" text NOT NULL,
	"platform" text,
	"region" text,
	"is_owner" boolean DEFAULT false NOT NULL,
	"source_document_id" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rift_ddragon_champion" (
	"version" text NOT NULL,
	"champion_id" integer NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"tags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	CONSTRAINT "rift_ddragon_champion_version_champion_id_pk" PRIMARY KEY("version","champion_id")
);
--> statement-breakpoint
CREATE TABLE "rift_duo_consent" (
	"id" serial PRIMARY KEY NOT NULL,
	"game_name" text NOT NULL,
	"tag_line" text NOT NULL,
	"puuid" text,
	"label" text NOT NULL,
	"consent_recorded_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rift_ingest_issue" (
	"id" serial PRIMARY KEY NOT NULL,
	"document_id" bigint NOT NULL,
	"resource_key" text NOT NULL,
	"issues" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rift_mastery" (
	"puuid" text NOT NULL,
	"champion_id" integer NOT NULL,
	"champion_level" integer NOT NULL,
	"champion_points" integer NOT NULL,
	"last_play_time" timestamp with time zone NOT NULL,
	"fetched_at" timestamp with time zone NOT NULL,
	CONSTRAINT "rift_mastery_puuid_champion_id_pk" PRIMARY KEY("puuid","champion_id")
);
--> statement-breakpoint
CREATE TABLE "rift_match" (
	"match_id" text PRIMARY KEY NOT NULL,
	"platform_id" text NOT NULL,
	"queue_id" integer NOT NULL,
	"game_version" text NOT NULL,
	"patch" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"duration_s" integer NOT NULL,
	"payload" jsonb NOT NULL,
	"source_document_id" bigint,
	"ingested_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rift_match_participant" (
	"match_id" text NOT NULL,
	"puuid" text NOT NULL,
	"champion_id" integer NOT NULL,
	"role" text,
	"win" boolean NOT NULL,
	CONSTRAINT "rift_match_participant_match_id_puuid_pk" PRIMARY KEY("match_id","puuid")
);
--> statement-breakpoint
CREATE TABLE "rift_notebook_entry" (
	"id" serial PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"query" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rift_owner_settings" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"publication_enabled" boolean DEFAULT false NOT NULL,
	"published_at" timestamp with time zone,
	"insight_preferences" jsonb DEFAULT '{"mutedCategories":[],"minStrength":"medium"}'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rift_owner_settings_singleton" CHECK ("rift_owner_settings"."id" = 1)
);
--> statement-breakpoint
CREATE TABLE "rift_private_note" (
	"id" serial PRIMARY KEY NOT NULL,
	"match_id" text NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rift_rank" (
	"puuid" text NOT NULL,
	"queue_type" text NOT NULL,
	"tier" text NOT NULL,
	"division" text NOT NULL,
	"league_points" integer NOT NULL,
	"wins" integer NOT NULL,
	"losses" integer NOT NULL,
	"source_document_id" bigint,
	"fetched_at" timestamp with time zone NOT NULL,
	CONSTRAINT "rift_rank_puuid_queue_type_pk" PRIMARY KEY("puuid","queue_type")
);
--> statement-breakpoint
CREATE TABLE "rift_timeline" (
	"match_id" text PRIMARY KEY NOT NULL,
	"payload" jsonb NOT NULL,
	"source_document_id" bigint,
	"ingested_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "rift_match_participant" ADD CONSTRAINT "rift_match_participant_match_id_rift_match_match_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."rift_match"("match_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "rift_ingest_issue_document_idx" ON "rift_ingest_issue" USING btree ("document_id");--> statement-breakpoint
CREATE INDEX "rift_match_started_at_idx" ON "rift_match" USING btree ("started_at");--> statement-breakpoint
CREATE INDEX "rift_match_patch_idx" ON "rift_match" USING btree ("patch");--> statement-breakpoint
CREATE INDEX "rift_match_participant_puuid_idx" ON "rift_match_participant" USING btree ("puuid");--> statement-breakpoint
CREATE INDEX "rift_private_note_match_idx" ON "rift_private_note" USING btree ("match_id");