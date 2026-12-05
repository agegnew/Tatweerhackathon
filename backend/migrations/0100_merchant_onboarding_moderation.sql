-- 0100 (merchant workstream BE-004/BE-005/BE-035): additive columns, constraints and history the
-- reference schema lacks for onboarding, invitations, verification review and moderation.

-- Demonstration merchants carry a visible label (03 §5, Business.isDemo). Set only by seed/operations.
ALTER TABLE businesses ADD COLUMN is_demo boolean NOT NULL DEFAULT false;

-- Versioned verification submissions. Producer type and applicant notes are private (never public DTOs).
ALTER TABLE business_verifications
  ADD COLUMN submission_version integer NOT NULL DEFAULT 1 CHECK (submission_version > 0),
  ADD COLUMN producer_type text,
  ADD COLUMN notes text;
CREATE UNIQUE INDEX business_verification_version_unique ON business_verifications(business_id, submission_version);
-- At most one submission awaits review per business (concurrent submissions cannot both succeed).
CREATE UNIQUE INDEX business_verification_one_open ON business_verifications(business_id) WHERE status = 'SUBMITTED';
CREATE INDEX business_verification_business_time ON business_verifications(business_id, created_at DESC);

-- Revocation time lets acceptance reject an invitation issued before a revocation (03 §7: a stale
-- invitation cannot restore revoked access).
ALTER TABLE business_memberships ADD COLUMN revoked_at timestamptz;
ALTER TABLE business_memberships ADD CONSTRAINT business_memberships_revoked_state
  CHECK (status = 'REVOKED' OR revoked_at IS NULL);

-- Invitation branch scope and delivery state (InvitationInput.allBranches, Invitation.deliveryStatus).
ALTER TABLE membership_invitations
  ADD COLUMN all_branches boolean NOT NULL DEFAULT false,
  ADD COLUMN delivery_status text NOT NULL DEFAULT 'QUEUED' CHECK (delivery_status IN ('QUEUED','SIMULATED','SENT'));
ALTER TABLE membership_invitations ADD CONSTRAINT membership_invitations_single_outcome
  CHECK (accepted_at IS NULL OR revoked_at IS NULL);
CREATE INDEX membership_invitation_pending ON membership_invitations(business_id, created_at DESC)
  WHERE accepted_at IS NULL AND revoked_at IS NULL;

-- Moderation: owning business/author for conflict-of-interest checks, the content snapshot the reporter
-- saw, the latest decision reason and a version for optimistic locking.
ALTER TABLE moderation_reports
  ADD COLUMN business_id uuid REFERENCES businesses(id),
  ADD COLUMN author_user_id uuid REFERENCES users(id),
  ADD COLUMN content_snapshot jsonb NOT NULL DEFAULT '{}',
  ADD COLUMN decision_reason text,
  ADD COLUMN reviewed_at timestamptz,
  ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK (version > 0);
CREATE INDEX moderation_reports_queue ON moderation_reports(region_id, status, created_at);
-- One open report per reporter and resource (repeat reports return the existing reference).
CREATE UNIQUE INDEX moderation_one_open_report ON moderation_reports(reported_by, resource_type, resource_id)
  WHERE status = 'OPEN';

-- Append-only decision and appeal history for each report (BR-041: decisions are reviewable).
CREATE TABLE moderation_decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id uuid NOT NULL REFERENCES moderation_reports(id),
  region_id uuid NOT NULL REFERENCES regions(id),
  kind text NOT NULL CHECK (kind IN ('DECISION','APPEAL')),
  action text CHECK (action IN ('HIDE','RESTORE','DISMISS')),
  reason text NOT NULL,
  actor_user_id uuid NOT NULL REFERENCES users(id),
  from_status text NOT NULL,
  to_status text NOT NULL,
  CHECK ((kind = 'DECISION') = (action IS NOT NULL)),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX moderation_decisions_report ON moderation_decisions(report_id, created_at);

CREATE INDEX branches_business_time ON branches(business_id, created_at);
CREATE INDEX audit_region_date ON audit_events(region_id, occurred_at DESC);
