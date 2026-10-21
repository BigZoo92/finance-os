CREATE TABLE "extraction_cache" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "extraction_cache_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"cache_key" text NOT NULL,
	"document_sha256" text NOT NULL,
	"task" text NOT NULL,
	"extractor_version" text NOT NULL,
	"schema_version" text NOT NULL,
	"model_id" text NOT NULL,
	"tier" text NOT NULL,
	"output" jsonb NOT NULL,
	"status" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "extraction_call" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "extraction_call_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"cache_key" text NOT NULL,
	"task" text NOT NULL,
	"tier" text NOT NULL,
	"model_id" text NOT NULL,
	"input_tokens" integer NOT NULL,
	"output_tokens" integer NOT NULL,
	"latency_ms" integer NOT NULL,
	"cost_usd" numeric(12, 6) NOT NULL,
	"cache_hit" boolean NOT NULL,
	"outcome" text NOT NULL,
	"request_id" text,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "kg_contradiction" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "kg_contradiction_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"left_key" text NOT NULL,
	"right_key" text NOT NULL,
	"subject" text NOT NULL,
	"predicate" text NOT NULL,
	"rule" text NOT NULL,
	"detail" text NOT NULL,
	"state" text NOT NULL,
	"resolution" text,
	"detected_at" timestamp with time zone NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "kg_dependency" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "kg_dependency_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"dependent_kind" text NOT NULL,
	"dependent_id" text NOT NULL,
	"assertion_key" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "kg_entity" (
	"id" text PRIMARY KEY NOT NULL,
	"type" text NOT NULL,
	"name" text NOT NULL,
	"attributes" jsonb,
	"source" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "kg_entity_alias" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "kg_entity_alias_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"entity_id" text NOT NULL,
	"scheme" text NOT NULL,
	"value" text NOT NULL,
	"valid_from" date,
	"valid_to" date,
	"source" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "kg_evidence" (
	"id" text PRIMARY KEY NOT NULL,
	"episode_id" text NOT NULL,
	"locator" text,
	"span_start" integer,
	"span_end" integer,
	"quote" text,
	"quote_sha256" text,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "kg_invalidation" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "kg_invalidation_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"dependent_kind" text NOT NULL,
	"dependent_id" text NOT NULL,
	"cause_assertion_key" text NOT NULL,
	"cause_version" integer NOT NULL,
	"path" jsonb NOT NULL,
	"reason" text NOT NULL,
	"invalidated_at" timestamp with time zone NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "graph_assertion" ADD COLUMN "available_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "graph_assertion" ADD COLUMN "extractor_version" text;--> statement-breakpoint
ALTER TABLE "graph_assertion" ADD COLUMN "confidence_method" text;--> statement-breakpoint
ALTER TABLE "graph_assertion" ADD COLUMN "evidence_id" text;--> statement-breakpoint
ALTER TABLE "kg_entity_alias" ADD CONSTRAINT "kg_entity_alias_entity_id_kg_entity_id_fk" FOREIGN KEY ("entity_id") REFERENCES "public"."kg_entity"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kg_evidence" ADD CONSTRAINT "kg_evidence_episode_id_graph_episode_id_fk" FOREIGN KEY ("episode_id") REFERENCES "public"."graph_episode"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "extraction_cache_key_unique" ON "extraction_cache" USING btree ("cache_key");--> statement-breakpoint
CREATE INDEX "extraction_cache_document_idx" ON "extraction_cache" USING btree ("document_sha256");--> statement-breakpoint
CREATE INDEX "extraction_call_task_idx" ON "extraction_call" USING btree ("task","recorded_at");--> statement-breakpoint
CREATE INDEX "kg_contradiction_pair_idx" ON "kg_contradiction" USING btree ("left_key","right_key","recorded_at");--> statement-breakpoint
CREATE UNIQUE INDEX "kg_dependency_unique" ON "kg_dependency" USING btree ("dependent_kind","dependent_id","assertion_key");--> statement-breakpoint
CREATE INDEX "kg_dependency_assertion_idx" ON "kg_dependency" USING btree ("assertion_key");--> statement-breakpoint
CREATE INDEX "kg_entity_type_idx" ON "kg_entity" USING btree ("type");--> statement-breakpoint
CREATE UNIQUE INDEX "kg_entity_alias_unique" ON "kg_entity_alias" USING btree ("scheme","value","entity_id","valid_from");--> statement-breakpoint
CREATE INDEX "kg_entity_alias_lookup_idx" ON "kg_entity_alias" USING btree ("scheme","value");--> statement-breakpoint
CREATE INDEX "kg_entity_alias_entity_idx" ON "kg_entity_alias" USING btree ("entity_id");--> statement-breakpoint
CREATE INDEX "kg_evidence_episode_idx" ON "kg_evidence" USING btree ("episode_id");--> statement-breakpoint
CREATE UNIQUE INDEX "kg_invalidation_unique" ON "kg_invalidation" USING btree ("dependent_kind","dependent_id","cause_assertion_key","cause_version");--> statement-breakpoint
CREATE INDEX "kg_invalidation_dependent_idx" ON "kg_invalidation" USING btree ("dependent_kind","dependent_id");--> statement-breakpoint
ALTER TABLE "graph_assertion" ADD CONSTRAINT "graph_assertion_partition_check" CHECK ("partition" IN ('household', 'world', 'research')) NOT VALID;--> statement-breakpoint
-- An LLM extraction can only live in the research quarantine, unless it was
-- promoted (a new version that names the promotion rule as confidence method).
ALTER TABLE "graph_assertion" ADD CONSTRAINT "graph_assertion_llm_quarantine_check" CHECK (
	"method" <> 'llm_extraction' OR "partition" = 'research' OR coalesce("confidence_method", '') LIKE 'promotion:%'
) NOT VALID;--> statement-breakpoint
-- Bitemporal reading of the journal: known_from/known_to (transaction time)
-- and available_at (public time) next to valid_from/valid_to (world time).
CREATE VIEW "graph_assertion_bitemporal" AS
SELECT
	a.*,
	a.recorded_at AS known_from,
	lead(a.recorded_at) OVER (PARTITION BY a.assertion_key ORDER BY a.version) AS known_to,
	coalesce(a.available_at, e.available_at) AS public_from
FROM "graph_assertion" a
JOIN "graph_episode" e ON e.id = a.episode_id;--> statement-breakpoint
DO $$
DECLARE
	append_only_table text;
BEGIN
	FOREACH append_only_table IN ARRAY ARRAY[
		'kg_entity', 'kg_entity_alias', 'kg_evidence', 'kg_dependency', 'kg_invalidation',
		'kg_contradiction', 'extraction_cache', 'extraction_call'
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
