DROP INDEX "exec_sim_fill_intent_idx";--> statement-breakpoint
CREATE UNIQUE INDEX "exec_sim_fill_intent_unique" ON "exec_sim_fill" USING btree ("intent_id");--> statement-breakpoint
ALTER TABLE "decision_episode" ADD CONSTRAINT "decision_episode_prev_hash_unique" UNIQUE NULLS NOT DISTINCT("prev_hash");--> statement-breakpoint
-- An approved order is bound to its hash: after creation only the state moves.
CREATE OR REPLACE FUNCTION "finance_os_exec_intent_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	IF TG_OP = 'DELETE' THEN
		RAISE EXCEPTION 'exec_intent rows are never deleted' USING ERRCODE = 'restrict_violation';
	END IF;
	IF (to_jsonb(NEW) - 'state' - 'updated_at') IS DISTINCT FROM (to_jsonb(OLD) - 'state' - 'updated_at') THEN
		RAISE EXCEPTION 'exec_intent: only state and updated_at may change after creation' USING ERRCODE = 'restrict_violation';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "exec_intent_order_immutable" BEFORE UPDATE OR DELETE ON "exec_intent" FOR EACH ROW EXECUTE FUNCTION "finance_os_exec_intent_guard"();
