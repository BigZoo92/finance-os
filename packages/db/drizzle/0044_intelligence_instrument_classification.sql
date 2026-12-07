CREATE TABLE "ledger_instrument_classification" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "ledger_instrument_classification_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"instrument_id" text NOT NULL,
	"asset_class" text NOT NULL,
	"is_broad_index" boolean,
	"pea_eligible" boolean,
	"source" text NOT NULL,
	"note" text,
	"valid_from" date NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ledger_instrument_classification" ADD CONSTRAINT "ledger_instrument_classification_instrument_id_ledger_instrument_id_fk" FOREIGN KEY ("instrument_id") REFERENCES "public"."ledger_instrument"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ledger_instrument_classification_lookup_idx" ON "ledger_instrument_classification" USING btree ("instrument_id","recorded_at");--> statement-breakpoint
-- Declarations are facts: a correction is a new row, never an update.
CREATE TRIGGER "ledger_instrument_classification_append_only" BEFORE UPDATE OR DELETE ON "ledger_instrument_classification" FOR EACH ROW EXECUTE FUNCTION "finance_os_forbid_ledger_mutation"();
--> statement-breakpoint
CREATE TRIGGER "ledger_instrument_classification_no_truncate" BEFORE TRUNCATE ON "ledger_instrument_classification" FOR EACH STATEMENT EXECUTE FUNCTION "finance_os_forbid_ledger_truncate"();
