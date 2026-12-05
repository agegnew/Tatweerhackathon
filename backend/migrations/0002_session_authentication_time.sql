-- 0002: record when a session last completed OTP verification so operations marked
-- "recent authentication" can require a fresh LOGIN/STEP_UP. Guest sessions never authenticate.
ALTER TABLE sessions ADD COLUMN authenticated_at timestamptz;
UPDATE sessions SET authenticated_at = created_at WHERE session_kind = 'USER';
ALTER TABLE sessions ADD CONSTRAINT sessions_authenticated_kind
  CHECK (session_kind = 'USER' OR authenticated_at IS NULL);
CREATE INDEX sessions_user_active ON sessions(user_id) WHERE revoked_at IS NULL;
CREATE INDEX otp_identifier_recent ON otp_challenges(identifier_hash, created_at DESC);
