CREATE TABLE "incident_case" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "incident_case_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"fingerprint" text NOT NULL,
	"provider" text NOT NULL,
	"category" text NOT NULL,
	"severity" text NOT NULL,
	"status" text NOT NULL,
	"repairable" boolean DEFAULT false NOT NULL,
	"occurrences" integer DEFAULT 1 NOT NULL,
	"first_seen_at" timestamp with time zone NOT NULL,
	"last_seen_at" timestamp with time zone NOT NULL,
	"escalated_at" timestamp with time zone,
	"recovered_at" timestamp with time zone,
	"last_request_id" text,
	"evidence" jsonb
);
--> statement-breakpoint
CREATE TABLE "incident_event" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "incident_event_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"incident_id" integer NOT NULL,
	"kind" text NOT NULL,
	"detail" jsonb NOT NULL,
	"at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "incident_notification" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "incident_notification_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"idempotency_key" text NOT NULL,
	"kind" text NOT NULL,
	"provider" text NOT NULL,
	"delivery" text NOT NULL,
	"text" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "integration_provider_state" (
	"provider" text PRIMARY KEY NOT NULL,
	"state" text NOT NULL,
	"state_since" timestamp with time zone NOT NULL,
	"consecutive_failures" integer DEFAULT 0 NOT NULL,
	"same_class_failures" integer DEFAULT 0 NOT NULL,
	"consecutive_successes" integer DEFAULT 0 NOT NULL,
	"last_run_at" timestamp with time zone,
	"last_success_at" timestamp with time zone,
	"last_failure_at" timestamp with time zone,
	"last_error_class" text,
	"last_request_id" text,
	"retry_requested_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "integration_run" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "integration_run_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"provider" text NOT NULL,
	"operation" text NOT NULL,
	"outcome" text NOT NULL,
	"error_class" text,
	"duration_ms" integer NOT NULL,
	"request_id" text NOT NULL,
	"item_count" integer,
	"connector_version" text,
	"state_after" text NOT NULL,
	"recorded_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "repair_attempt" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "repair_attempt_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"incident_id" integer NOT NULL,
	"fingerprint" text NOT NULL,
	"provider" text NOT NULL,
	"mode" text NOT NULL,
	"status" text NOT NULL,
	"attempt" integer NOT NULL,
	"verdict" jsonb,
	"task" jsonb,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "repair_audit_event" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "repair_audit_event_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"attempt_id" integer,
	"fingerprint" text NOT NULL,
	"step" text NOT NULL,
	"outcome" text NOT NULL,
	"detail" jsonb NOT NULL,
	"at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "repair_budget_usage" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "repair_budget_usage_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"attempt_id" integer,
	"cost_micro_usd" bigint NOT NULL,
	"at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "repair_kill_switch" (
	"scope" text PRIMARY KEY NOT NULL,
	"stopped" boolean NOT NULL,
	"reason" text,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "incident_event" ADD CONSTRAINT "incident_event_incident_id_incident_case_id_fk" FOREIGN KEY ("incident_id") REFERENCES "public"."incident_case"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repair_attempt" ADD CONSTRAINT "repair_attempt_incident_id_incident_case_id_fk" FOREIGN KEY ("incident_id") REFERENCES "public"."incident_case"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "incident_case_active_fingerprint_unique" ON "incident_case" USING btree ("fingerprint") WHERE "incident_case"."status" <> 'recovered';--> statement-breakpoint
CREATE INDEX "incident_case_provider_status_idx" ON "incident_case" USING btree ("provider","status");--> statement-breakpoint
CREATE INDEX "incident_case_fingerprint_seen_idx" ON "incident_case" USING btree ("fingerprint","last_seen_at");--> statement-breakpoint
CREATE INDEX "incident_event_incident_idx" ON "incident_event" USING btree ("incident_id","at");--> statement-breakpoint
CREATE UNIQUE INDEX "incident_notification_idempotency_unique" ON "incident_notification" USING btree ("idempotency_key");--> statement-breakpoint
CREATE INDEX "incident_notification_provider_created_idx" ON "incident_notification" USING btree ("provider","created_at");--> statement-breakpoint
CREATE INDEX "integration_run_provider_recorded_idx" ON "integration_run" USING btree ("provider","recorded_at");--> statement-breakpoint
CREATE UNIQUE INDEX "repair_attempt_active_fingerprint_unique" ON "repair_attempt" USING btree ("fingerprint") WHERE "repair_attempt"."status" in ('running', 'awaiting_ci');--> statement-breakpoint
CREATE INDEX "repair_attempt_fingerprint_started_idx" ON "repair_attempt" USING btree ("fingerprint","started_at");--> statement-breakpoint
CREATE INDEX "repair_audit_event_fingerprint_idx" ON "repair_audit_event" USING btree ("fingerprint","at");--> statement-breakpoint
CREATE INDEX "repair_budget_usage_at_idx" ON "repair_budget_usage" USING btree ("at");