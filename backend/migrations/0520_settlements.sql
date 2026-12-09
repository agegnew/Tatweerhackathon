-- 0520 (BE-032 settlement statements and payout simulation; range 0520-0539).
-- The reference schema (0001) defines settlement_allocations (one simulated merchant payable per Liwa Box child order,
-- is_simulated forced true) and settlement_adjustments (changes against an allocation). No writer existed before
-- BE-032, so both tables are empty and the NOT NULL columns need no backfill. This migration adds the statement scope
-- (region, order group, campaign version), the one-time simulated release fact, the list indexes, and the database
-- rules that keep statements append-only: an allocation's money and terms never change after insert and adjustments
-- are never updated or deleted. These are application-role controls (a database superuser can still bypass them);
-- TRUNCATE (guarded demo reset only) is not a row operation.

ALTER TABLE settlement_allocations
  ADD COLUMN region_id uuid NOT NULL REFERENCES regions(id),
  ADD COLUMN order_group_id uuid NOT NULL REFERENCES order_groups(id),
  ADD COLUMN campaign_version_id uuid NOT NULL REFERENCES campaign_versions(id),
  ADD COLUMN released_minor bigint CHECK (released_minor >= 0),
  ADD COLUMN released_at timestamptz,
  ADD COLUMN released_by uuid REFERENCES users(id);
-- A simulated release is one fact: amount, time and actor together.
ALTER TABLE settlement_allocations ADD CONSTRAINT settlement_allocations_release_fact
  CHECK ((released_at IS NULL AND released_minor IS NULL AND released_by IS NULL)
      OR (released_at IS NOT NULL AND released_minor IS NOT NULL));
ALTER TABLE settlement_allocations ADD CONSTRAINT settlement_allocations_paid_is_released
  CHECK (status <> 'SIMULATED_PAID' OR released_at IS NOT NULL);

CREATE INDEX settlement_allocations_business_created ON settlement_allocations(business_id, created_at DESC, id DESC);
CREATE INDEX settlement_allocations_region_created ON settlement_allocations(region_id, created_at DESC, id DESC);
CREATE INDEX settlement_allocations_group ON settlement_allocations(order_group_id);
CREATE INDEX settlement_adjustments_allocation ON settlement_adjustments(settlement_allocation_id, created_at, id);
CREATE INDEX settlement_adjustments_refund ON settlement_adjustments(refund_id) WHERE refund_id IS NOT NULL;

-- The payable is frozen at insert: scope, money and terms snapshot never change; the release can be recorded once.
-- Only the status (recomputed from facts) and the first release may be written afterwards. Rows are never deleted.
CREATE FUNCTION settlement_allocations_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'settlement allocation % cannot be deleted', OLD.id USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.order_id IS DISTINCT FROM OLD.order_id OR NEW.business_id IS DISTINCT FROM OLD.business_id
     OR NEW.region_id IS DISTINCT FROM OLD.region_id OR NEW.order_group_id IS DISTINCT FROM OLD.order_group_id
     OR NEW.campaign_version_id IS DISTINCT FROM OLD.campaign_version_id
     OR NEW.amount_minor IS DISTINCT FROM OLD.amount_minor OR NEW.fee_minor IS DISTINCT FROM OLD.fee_minor
     OR NEW.terms_snapshot IS DISTINCT FROM OLD.terms_snapshot OR NEW.is_simulated IS DISTINCT FROM OLD.is_simulated
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR (OLD.released_at IS NOT NULL AND (NEW.released_at IS DISTINCT FROM OLD.released_at
         OR NEW.released_minor IS DISTINCT FROM OLD.released_minor OR NEW.released_by IS DISTINCT FROM OLD.released_by)) THEN
    RAISE EXCEPTION 'settlement allocation % is frozen; record changes as adjustments', OLD.id USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER settlement_allocations_frozen
  BEFORE UPDATE OR DELETE ON settlement_allocations
  FOR EACH ROW EXECUTE FUNCTION settlement_allocations_guard();

CREATE FUNCTION settlement_adjustments_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'settlement_adjustments is append-only (% rejected)', TG_OP USING ERRCODE = 'restrict_violation';
END;
$$;
CREATE TRIGGER settlement_adjustments_no_update_delete
  BEFORE UPDATE OR DELETE ON settlement_adjustments
  FOR EACH ROW EXECUTE FUNCTION settlement_adjustments_append_only();

-- Deployed environments run as `liwa_app` (infrastructure/postgres/init): no UPDATE/DELETE on adjustments and no
-- DELETE on allocations. Local/test databases have no such role.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'liwa_app') THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON settlement_adjustments FROM liwa_app;
    REVOKE DELETE, TRUNCATE ON settlement_allocations FROM liwa_app;
  END IF;
END
$$;
