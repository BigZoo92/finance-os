CREATE TYPE "public"."chess_job_status" AS ENUM('queued', 'running', 'done', 'failed', 'cancelled');--> statement-breakpoint
CREATE TABLE "chess_analysis" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"game_id" bigint NOT NULL,
	"engine_name" text NOT NULL,
	"plan_key" text NOT NULL,
	"record" jsonb NOT NULL,
	"analyzed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "chess_analysis_job" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"game_id" bigint NOT NULL,
	"depth" text DEFAULT 'fast' NOT NULL,
	"priority" integer DEFAULT 0 NOT NULL,
	"status" "chess_job_status" DEFAULT 'queued' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"error_code" text,
	"requested_by" text DEFAULT 'auto' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "chess_engine_cache" (
	"cache_key" text PRIMARY KEY NOT NULL,
	"position_key" text NOT NULL,
	"result" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "chess_game" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"source" text NOT NULL,
	"source_game_id" text NOT NULL,
	"raw_document_id" bigint,
	"player_username" text NOT NULL,
	"played_at" timestamp with time zone,
	"time_class" text NOT NULL,
	"rules" text DEFAULT 'chess' NOT NULL,
	"result" text NOT NULL,
	"termination" text NOT NULL,
	"pgn_sha256" text NOT NULL,
	"record" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "chess_journal_entry" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"entry_date" date NOT NULL,
	"game_source_id" text,
	"note" text NOT NULL,
	"tags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "chess_move" (
	"game_id" bigint NOT NULL,
	"ply" integer NOT NULL,
	"san" text NOT NULL,
	"uci" text NOT NULL,
	"position_key" text NOT NULL,
	"clock_ms" integer,
	CONSTRAINT "chess_move_game_id_ply_pk" PRIMARY KEY("game_id","ply")
);
--> statement-breakpoint
CREATE TABLE "chess_position" (
	"position_key" text PRIMARY KEY NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "chess_settings" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"chesscom_username" text,
	"sync_enabled" boolean DEFAULT false NOT NULL,
	"publication_enabled" boolean DEFAULT false NOT NULL,
	"timezone" text DEFAULT 'UTC' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "chess_training_card" (
	"exercise_id" text PRIMARY KEY NOT NULL,
	"state" jsonb NOT NULL,
	"due_on" date NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "chess_analysis" ADD CONSTRAINT "chess_analysis_game_id_chess_game_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."chess_game"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chess_analysis_job" ADD CONSTRAINT "chess_analysis_job_game_id_chess_game_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."chess_game"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chess_move" ADD CONSTRAINT "chess_move_game_id_chess_game_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."chess_game"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "chess_analysis_game_plan_uidx" ON "chess_analysis" USING btree ("game_id","engine_name","plan_key");--> statement-breakpoint
CREATE INDEX "chess_analysis_job_queue_idx" ON "chess_analysis_job" USING btree ("status","priority","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "chess_analysis_job_open_uidx" ON "chess_analysis_job" USING btree ("game_id","depth") WHERE status in ('queued', 'running');--> statement-breakpoint
CREATE UNIQUE INDEX "chess_game_source_uidx" ON "chess_game" USING btree ("source","source_game_id");--> statement-breakpoint
CREATE INDEX "chess_game_played_at_idx" ON "chess_game" USING btree ("played_at");--> statement-breakpoint
CREATE INDEX "chess_journal_entry_date_idx" ON "chess_journal_entry" USING btree ("entry_date");--> statement-breakpoint
CREATE INDEX "chess_move_position_idx" ON "chess_move" USING btree ("position_key");