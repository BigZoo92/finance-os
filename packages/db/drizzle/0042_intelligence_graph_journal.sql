CREATE TABLE "graph_assertion" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "graph_assertion_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"assertion_key" text NOT NULL,
	"version" integer NOT NULL,
	"subject_type" text NOT NULL,
	"subject_id" text NOT NULL,
	"predicate" text NOT NULL,
	"object_type" text NOT NULL,
	"object_id" text,
	"object_value" jsonb,
	"properties" jsonb,
	"valid_from" date,
	"valid_to" date,
	"status" text NOT NULL,
	"partition" text NOT NULL,
	"episode_id" text NOT NULL,
	"method" text NOT NULL,
	"confidence" numeric(5, 4),
	"review_by" date,
	"supersedes_id" integer,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "graph_episode" (
	"id" text PRIMARY KEY NOT NULL,
	"source_kind" text NOT NULL,
	"source_ref" text NOT NULL,
	"title" text NOT NULL,
	"url" text,
	"published_at" timestamp with time zone,
	"available_at" timestamp with time zone NOT NULL,
	"first_seen_at" timestamp with time zone NOT NULL,
	"raw_artifact_sha256" text,
	"independence_group" text NOT NULL,
	"reliability" jsonb,
	"partition" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "graph_snapshot" (
	"id" text PRIMARY KEY NOT NULL,
	"engine" text NOT NULL,
	"recorded_as_of" timestamp with time zone NOT NULL,
	"ontology_version" text NOT NULL,
	"projector_version" text NOT NULL,
	"node_count" integer NOT NULL,
	"edge_count" integer NOT NULL,
	"fingerprint" text NOT NULL,
	"location" text NOT NULL,
	"status" text NOT NULL,
	"build_ms" integer NOT NULL,
	"built_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "graph_assertion" ADD CONSTRAINT "graph_assertion_episode_id_graph_episode_id_fk" FOREIGN KEY ("episode_id") REFERENCES "public"."graph_episode"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "graph_assertion_key_version_unique" ON "graph_assertion" USING btree ("assertion_key","version");--> statement-breakpoint
CREATE INDEX "graph_assertion_subject_idx" ON "graph_assertion" USING btree ("subject_type","subject_id");--> statement-breakpoint
CREATE INDEX "graph_assertion_object_idx" ON "graph_assertion" USING btree ("object_type","object_id");--> statement-breakpoint
CREATE INDEX "graph_assertion_recorded_idx" ON "graph_assertion" USING btree ("recorded_at");--> statement-breakpoint
CREATE INDEX "graph_episode_available_idx" ON "graph_episode" USING btree ("available_at");--> statement-breakpoint
CREATE INDEX "graph_snapshot_built_idx" ON "graph_snapshot" USING btree ("built_at");--> statement-breakpoint
-- The assertion journal is append-only (same guard as 0039).
DO $$
DECLARE
	append_only_table text;
BEGIN
	FOREACH append_only_table IN ARRAY ARRAY['graph_episode', 'graph_assertion']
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
