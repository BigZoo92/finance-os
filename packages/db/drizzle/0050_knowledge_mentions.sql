CREATE TABLE "kg_mention" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "kg_mention_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"mention_key" text NOT NULL,
	"episode_id" text NOT NULL,
	"evidence_id" text,
	"mention_type" text NOT NULL,
	"mention_name" text NOT NULL,
	"identifiers" jsonb NOT NULL,
	"resolution" text NOT NULL,
	"entity_id" text,
	"candidates" jsonb NOT NULL,
	"reason" text,
	"extractor_version" text NOT NULL,
	"resolver_version" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "kg_mention" ADD CONSTRAINT "kg_mention_episode_id_graph_episode_id_fk" FOREIGN KEY ("episode_id") REFERENCES "public"."graph_episode"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "kg_mention_key_unique" ON "kg_mention" USING btree ("mention_key");--> statement-breakpoint
CREATE INDEX "kg_mention_episode_idx" ON "kg_mention" USING btree ("episode_id");--> statement-breakpoint
CREATE INDEX "kg_mention_resolution_idx" ON "kg_mention" USING btree ("resolution","recorded_at");--> statement-breakpoint
-- Mention resolutions are append-only like the other knowledge tables (0048).
CREATE TRIGGER "kg_mention_append_only" BEFORE UPDATE OR DELETE ON "kg_mention" FOR EACH ROW EXECUTE FUNCTION "finance_os_forbid_ledger_mutation"();--> statement-breakpoint
CREATE TRIGGER "kg_mention_no_truncate" BEFORE TRUNCATE ON "kg_mention" FOR EACH STATEMENT EXECUTE FUNCTION "finance_os_forbid_ledger_truncate"();