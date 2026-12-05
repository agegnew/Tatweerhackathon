-- 0160 (BE-026/BE-027): delivery bookkeeping for notifications and append-only consent evidence.
-- Bounded provider retries need per-delivery attempt state; the reference schema only had a status.
ALTER TABLE notifications
  ADD COLUMN attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  ADD COLUMN next_attempt_at timestamptz,
  ADD COLUMN last_error_code text,
  ADD COLUMN sent_at timestamptz;

-- Delivery worker queue and campaign progress.
CREATE INDEX notification_delivery_queue ON notifications(next_attempt_at, created_at) WHERE status = 'QUEUED';
CREATE INDEX notification_campaign_delivery ON notifications(campaign_id, status) WHERE campaign_id IS NOT NULL;
CREATE INDEX notification_provider_reference ON notifications(provider_reference) WHERE provider_reference IS NOT NULL;
CREATE INDEX notification_campaign_due ON notification_campaigns(send_at) WHERE status = 'SCHEDULED';
CREATE INDEX notification_campaign_business ON notification_campaigns(business_id, created_at DESC) WHERE business_id IS NOT NULL;
CREATE INDEX notification_campaign_region ON notification_campaigns(region_id, created_at DESC) WHERE region_id IS NOT NULL;

-- Audience resolution by sender (consented users of one business/region) and follower lookups.
CREATE INDEX consent_business_audience ON communication_consents(business_id, channel, purpose) WHERE granted AND business_id IS NOT NULL;
CREATE INDEX consent_region_audience ON communication_consents(region_id, channel, purpose) WHERE granted AND region_id IS NOT NULL;
CREATE INDEX consent_user_created ON communication_consents(user_id, created_at DESC);
CREATE INDEX consent_event_consent ON consent_events(consent_id, created_at);
CREATE INDEX follow_business ON follows(business_id);
CREATE INDEX follow_user_created ON follows(user_id, created_at DESC);

-- Consent evidence is append-only (11-DATABASE-DESIGN §10; reference schema footer).
CREATE FUNCTION consent_events_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'consent_events is append-only';
END;
$$;
CREATE TRIGGER consent_events_no_update_delete
  BEFORE UPDATE OR DELETE ON consent_events
  FOR EACH ROW EXECUTE FUNCTION consent_events_append_only();
