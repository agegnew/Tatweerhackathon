-- 0400 (BE-036): append-only audit history, privacy request processing state and encrypted export storage.
-- Retention schedules are configuration (D-011 is OPEN-LIVE); nothing here encodes a legal retention period.

-- Audit history is append-only for the application role (14-SECURITY §9). This is an application control:
-- a database superuser can still bypass it. TRUNCATE (guarded demo reset only) is not a row operation.
CREATE FUNCTION audit_events_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_events is append-only (% rejected)', TG_OP USING ERRCODE = 'restrict_violation';
END;
$$;
CREATE TRIGGER audit_events_no_update_delete
  BEFORE UPDATE OR DELETE ON audit_events
  FOR EACH ROW EXECUTE FUNCTION audit_events_append_only();

-- Deployed environments run the API/worker as the limited role `liwa_app` (infrastructure/postgres/init): it may
-- append audit rows but holds no UPDATE/DELETE/TRUNCATE on them. Local/test databases have no such role.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'liwa_app') THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON audit_events FROM liwa_app;
  END IF;
END
$$;

-- Privacy requests: the reference table keeps kind/status/reason/completed_at; processing adds a due time
-- (deletion grace), bounded retries, a PII-free outcome summary and the encrypted, expiring export document.
ALTER TABLE privacy_requests
  ADD COLUMN due_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  ADD COLUMN last_error_code text,
  ADD COLUMN outcome jsonb NOT NULL DEFAULT '{}',
  ADD COLUMN export_encrypted bytea,
  ADD COLUMN export_expires_at timestamptz,
  ADD COLUMN export_purged_at timestamptz;

ALTER TABLE privacy_requests ADD CONSTRAINT privacy_requests_export_only
  CHECK (kind = 'EXPORT' OR (export_encrypted IS NULL AND export_expires_at IS NULL));
ALTER TABLE privacy_requests ADD CONSTRAINT privacy_requests_export_expiry
  CHECK (export_encrypted IS NULL OR export_expires_at IS NOT NULL);
ALTER TABLE privacy_requests ADD CONSTRAINT privacy_requests_completed_time
  CHECK (status NOT IN ('COMPLETED','REJECTED') OR completed_at IS NOT NULL);

-- At most one open request of each kind per user: a retry returns the open request instead of a second one.
CREATE UNIQUE INDEX privacy_requests_one_open ON privacy_requests(user_id, kind)
  WHERE status IN ('REQUESTED','VERIFYING','PROCESSING');
CREATE INDEX privacy_requests_due ON privacy_requests(due_at) WHERE status IN ('REQUESTED','PROCESSING');
CREATE INDEX privacy_requests_user ON privacy_requests(user_id, created_at DESC, id DESC);
CREATE INDEX privacy_requests_export_expiry_idx ON privacy_requests(export_expires_at) WHERE export_encrypted IS NOT NULL;

-- Retention sweeps scan by age.
CREATE INDEX otp_challenges_expires ON otp_challenges(expires_at);
CREATE INDEX idempotency_records_expires ON idempotency_records(expires_at);
