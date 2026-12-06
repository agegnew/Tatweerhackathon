-- 0320 (BE-017 / BE-018 / BE-021): challenge version lineage, reward-grant corrections and loyalty indexes.
--
-- Challenges: every version is its own immutable eligibility row (11-DATABASE-DESIGN §7). A lineage groups the
-- versions of one challenge so that editing published terms drafts a successor version instead of changing
-- existing entitlements (updateMerchantChallenge). At most one open draft exists per lineage.
ALTER TABLE challenges ADD COLUMN lineage_id uuid;
ALTER TABLE challenges ADD COLUMN supersedes_id uuid REFERENCES challenges(id);
ALTER TABLE challenges ADD COLUMN published_at timestamptz;
ALTER TABLE challenges ADD COLUMN created_by uuid REFERENCES users(id);
UPDATE challenges SET lineage_id = id WHERE lineage_id IS NULL;
-- A row inserted without a lineage (seed/fixtures written against the reference schema) starts its own lineage.
CREATE FUNCTION challenges_default_lineage() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.lineage_id IS NULL THEN
    NEW.lineage_id := NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER challenges_default_lineage BEFORE INSERT ON challenges
  FOR EACH ROW EXECUTE FUNCTION challenges_default_lineage();
ALTER TABLE challenges ALTER COLUMN lineage_id SET NOT NULL;
CREATE UNIQUE INDEX challenge_lineage_version ON challenges(lineage_id, version);
CREATE UNIQUE INDEX challenge_lineage_one_draft ON challenges(lineage_id) WHERE status = 'DRAFT';
CREATE INDEX challenge_program_status ON challenges(program_id, status, starts_at);
CREATE INDEX challenge_business_created ON challenges(business_id, created_at DESC, id DESC) WHERE business_id IS NOT NULL;
CREATE INDEX challenge_progress_user ON challenge_progress(user_id, challenge_id);

-- Reward grants: the source challenge version (for revocation on lost qualification) and the plain-language
-- reason of a terminal correction (REVOKED/EXPIRED are historical states with a reason, 07-PASSPORT §7).
ALTER TABLE reward_grants ADD COLUMN challenge_id uuid REFERENCES challenges(id);
ALTER TABLE reward_grants ADD COLUMN status_reason text;
CREATE INDEX reward_grant_challenge_user ON reward_grants(challenge_id, user_id) WHERE challenge_id IS NOT NULL;
CREATE INDEX reward_grant_available_expiry ON reward_grants(expires_at) WHERE status = 'AVAILABLE';
CREATE INDEX reward_definition_challenge ON reward_definitions(challenge_id) WHERE challenge_id IS NOT NULL;
CREATE INDEX reward_definition_business ON reward_definitions(business_id, created_at DESC, id DESC) WHERE business_id IS NOT NULL;
CREATE INDEX reward_redemption_open_expiry ON reward_redemptions(expires_at) WHERE status = 'RESERVED';

-- An already-redeemed grant whose qualification is later invalidated (refund/reversal) is never clawed back:
-- it becomes a flagged, reviewable exception (BR-039, T-048). One open record per grant and kind.
CREATE TABLE reward_grant_exceptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reward_grant_id uuid NOT NULL REFERENCES reward_grants(id),
  business_id uuid REFERENCES businesses(id),
  kind text NOT NULL CHECK (kind IN ('SPENT_GRANT_DISQUALIFIED')),
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','RESOLVED')),
  detail jsonb NOT NULL DEFAULT '{}',
  UNIQUE(reward_grant_id, kind),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Visits/experiences: lookups by branch/user for rotation, rate limiting and support review.
CREATE INDEX visit_challenge_branch_expiry ON visit_challenges(branch_id, expires_at DESC);
CREATE INDEX visitor_proof_user_created ON visitor_proofs(user_id, created_at DESC);
CREATE INDEX visit_checkin_branch_date ON visit_checkins(branch_id, local_date);
CREATE INDEX experience_attendance_business ON experience_attendances(business_id, created_at DESC);
