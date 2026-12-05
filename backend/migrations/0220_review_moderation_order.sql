-- 0220 (BE-019): ordering guard for moderation decisions applied to reviews by the `moderation.decided`
-- outbox consumer. A decision is applied only when it is newer than the last applied one, so a delayed or
-- redelivered older HIDE cannot override a later RESTORE (outbox redelivery/reordering, guide §3 rule 9).
ALTER TABLE reviews ADD COLUMN moderated_at timestamptz;
CREATE INDEX review_business_public ON reviews(business_id, created_at DESC, id DESC) WHERE status = 'PUBLISHED';
