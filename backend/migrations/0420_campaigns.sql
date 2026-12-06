-- 0420 (BE-029): community campaign proposals, versioned terms and merchant consent.
-- The reference schema (0001) already defines campaigns, campaign_versions, campaign_participations,
-- campaign_products, campaign_funding, campaign_operator_grants and campaign_capacity. This migration adds the
-- lifecycle bookkeeping, acceptance/decision evidence and the database-level immutability of offered terms.

-- Campaign: which version customers are served (the latest version may be a pending successor), and why the
-- status last changed (pause reason, automatic pause after a withdrawal).
ALTER TABLE campaigns
  ADD COLUMN published_version_id uuid REFERENCES campaign_versions(id),
  ADD COLUMN status_reason text,
  ADD COLUMN status_changed_at timestamptz NOT NULL DEFAULT now();

-- Version: merchant-facing terms hash, the moment it was first offered to merchants (sealed: immutable from then
-- on), its author and the purchase cutoff copied from the fulfillment plan for checkout use (BE-031).
ALTER TABLE campaign_versions
  ADD COLUMN terms_hash text,
  ADD COLUMN sealed_at timestamptz,
  ADD COLUMN created_by uuid REFERENCES users(id),
  ADD COLUMN purchase_cutoff_at timestamptz;
ALTER TABLE campaign_versions ADD CONSTRAINT campaign_versions_cutoff_in_window
  CHECK (purchase_cutoff_at IS NULL OR (purchase_cutoff_at >= starts_at AND purchase_cutoff_at <= ends_at));
ALTER TABLE campaign_versions ADD CONSTRAINT campaign_versions_sealed_hash
  CHECK (sealed_at IS NULL OR terms_hash IS NOT NULL);
ALTER TABLE campaign_versions ADD CONSTRAINT campaign_versions_published_sealed
  CHECK (published_at IS NULL OR sealed_at IS NOT NULL);

-- Participation: who invited, which membership authority accepted (evidence of owner/delegated consent), and the
-- decline/withdrawal decision. An accepted or withdrawn participation always carries its acceptance evidence.
ALTER TABLE campaign_participations
  ADD COLUMN invited_by uuid REFERENCES users(id),
  ADD COLUMN accepted_membership_id uuid REFERENCES business_memberships(id),
  ADD COLUMN decided_by uuid REFERENCES users(id),
  ADD COLUMN decided_at timestamptz,
  ADD COLUMN decision_reason text;
ALTER TABLE campaign_participations ADD CONSTRAINT campaign_participations_acceptance_evidence
  CHECK (status NOT IN ('ACCEPTED','WITHDRAWN')
         OR (accepted_by IS NOT NULL AND accepted_at IS NOT NULL AND terms_hash IS NOT NULL AND accepted_membership_id IS NOT NULL));
ALTER TABLE campaign_participations ADD CONSTRAINT campaign_participations_decision_evidence
  CHECK (status NOT IN ('DECLINED','WITHDRAWN') OR (decided_by IS NOT NULL AND decided_at IS NOT NULL));

-- Funding: who recorded the commitment; one record per commitment reference and version.
ALTER TABLE campaign_funding ADD COLUMN committed_by uuid REFERENCES users(id);
CREATE UNIQUE INDEX campaign_funding_reference ON campaign_funding(campaign_version_id, commitment_reference);

-- Operator grants carry only the two campaign fulfillment permissions.
ALTER TABLE campaign_operator_grants ADD CONSTRAINT campaign_operator_grants_permissions
  CHECK (cardinality(permissions) > 0 AND permissions <@ ARRAY['fulfillment.read','fulfillment.operate']::text[]);

CREATE INDEX campaigns_region_created ON campaigns(region_id, created_at DESC, id DESC);
CREATE INDEX campaigns_public_listing ON campaigns(created_at DESC, id DESC) WHERE status = 'PUBLISHED';
CREATE INDEX campaign_participations_business ON campaign_participations(business_id, created_at DESC, id DESC);
CREATE INDEX campaign_participations_accepted_by ON campaign_participations(accepted_by) WHERE accepted_by IS NOT NULL;
CREATE INDEX campaign_participations_decided_by ON campaign_participations(decided_by) WHERE decided_by IS NOT NULL;
CREATE INDEX campaign_products_participation ON campaign_products(participation_id);
CREATE INDEX campaign_operator_grants_user ON campaign_operator_grants(user_id);

-- A version offered to merchants (sealed) or published is immutable: material changes create a successor version
-- (08 §4, BR-034). This is an application control backed by the database; TRUNCATE (guarded demo reset) is not a
-- row operation.
CREATE FUNCTION campaign_versions_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.sealed_at IS NULL AND OLD.published_at IS NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'campaign version % is sealed and cannot be deleted', OLD.id USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.campaign_id IS DISTINCT FROM OLD.campaign_id OR NEW.version IS DISTINCT FROM OLD.version
     OR NEW.price_minor IS DISTINCT FROM OLD.price_minor OR NEW.item_count IS DISTINCT FROM OLD.item_count
     OR NEW.max_boxes IS DISTINCT FROM OLD.max_boxes OR NEW.rules IS DISTINCT FROM OLD.rules
     OR NEW.fulfillment_plan IS DISTINCT FROM OLD.fulfillment_plan OR NEW.cost_policy IS DISTINCT FROM OLD.cost_policy
     OR NEW.starts_at IS DISTINCT FROM OLD.starts_at OR NEW.ends_at IS DISTINCT FROM OLD.ends_at
     OR NEW.purchase_cutoff_at IS DISTINCT FROM OLD.purchase_cutoff_at OR NEW.terms_hash IS DISTINCT FROM OLD.terms_hash
     OR NEW.sealed_at IS DISTINCT FROM OLD.sealed_at
     OR (OLD.published_at IS NOT NULL AND NEW.published_at IS DISTINCT FROM OLD.published_at) THEN
    RAISE EXCEPTION 'campaign version % is sealed and immutable', OLD.id USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER campaign_versions_immutable
  BEFORE UPDATE OR DELETE ON campaign_versions
  FOR EACH ROW EXECUTE FUNCTION campaign_versions_guard();

-- Products of a published version keep their accepted terms: payout, reference price, variant, branch and per-box
-- cap never change, rows are never deleted, and the allocation can only shrink (never below reserved + sold, which
-- the reference CHECK already enforces). Reserved/sold counters and `active` remain writable for checkout (BE-031)
-- and withdrawal.
CREATE FUNCTION campaign_products_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  is_published boolean;
BEGIN
  SELECT v.published_at IS NOT NULL INTO is_published
    FROM campaign_participations p JOIN campaign_versions v ON v.id = p.campaign_version_id
   WHERE p.id = OLD.participation_id;
  IF COALESCE(is_published, false) THEN
    IF TG_OP = 'DELETE' THEN
      RAISE EXCEPTION 'campaign product % belongs to a published version', OLD.id USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW.participation_id IS DISTINCT FROM OLD.participation_id OR NEW.business_id IS DISTINCT FROM OLD.business_id
       OR NEW.variant_id IS DISTINCT FROM OLD.variant_id OR NEW.branch_id IS DISTINCT FROM OLD.branch_id
       OR NEW.payout_per_unit_minor IS DISTINCT FROM OLD.payout_per_unit_minor
       OR NEW.reference_price_minor IS DISTINCT FROM OLD.reference_price_minor
       OR NEW.max_per_box IS DISTINCT FROM OLD.max_per_box
       OR NEW.allocated_quantity > OLD.allocated_quantity THEN
      RAISE EXCEPTION 'campaign product % belongs to a published version; only allocation reductions are allowed', OLD.id
        USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER campaign_products_published_terms
  BEFORE UPDATE OR DELETE ON campaign_products
  FOR EACH ROW EXECUTE FUNCTION campaign_products_guard();
