CREATE TABLE "provider_call_budget" (
	"provider" text NOT NULL,
	"day" date NOT NULL,
	"calls" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "provider_call_budget_provider_day_unique" ON "provider_call_budget" USING btree ("provider","day");