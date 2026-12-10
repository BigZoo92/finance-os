CREATE TABLE "ingest_cursor" (
	"provider" text NOT NULL,
	"scope_key" text NOT NULL,
	"cursor" jsonb NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "ingest_cursor_provider_scope_key_pk" PRIMARY KEY("provider","scope_key")
);
--> statement-breakpoint
CREATE TABLE "ingest_raw_document" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"resource_key" text NOT NULL,
	"fetched_at" timestamp with time zone NOT NULL,
	"http_status" integer NOT NULL,
	"etag" text,
	"last_modified" text,
	"content_sha256" text NOT NULL,
	"payload" jsonb NOT NULL,
	"schema_version" integer DEFAULT 1 NOT NULL,
	"processed_at" timestamp with time zone,
	CONSTRAINT "ingest_raw_document_provider_resource_sha_uq" UNIQUE("provider","resource_key","content_sha256")
);
--> statement-breakpoint
CREATE TABLE "ingest_target" (
	"provider" text NOT NULL,
	"target_key" text NOT NULL,
	"config" jsonb NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "ingest_target_provider_target_key_pk" PRIMARY KEY("provider","target_key")
);
--> statement-breakpoint
CREATE INDEX "ingest_raw_document_unprocessed_idx" ON "ingest_raw_document" USING btree ("provider","id") WHERE "ingest_raw_document"."processed_at" is null;