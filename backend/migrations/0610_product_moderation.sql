-- 0610 (backend-A, A11): moderation visibility for catalog products, kept separate from the merchant lifecycle
-- (status DRAFT/ACTIVE/ARCHIVED), exactly like posts and events (0240). A moderation HIDE removes an ACTIVE product
-- from every public read; RESTORE brings it back only while the merchant still has it ACTIVE; publishing, hiding
-- or archiving by the merchant cannot clear a HIDE. moderated_at orders HIDE/RESTORE decisions so a delayed or
-- redelivered older decision cannot override a newer one. moderation_reason is shown to the business only.
ALTER TABLE products
  ADD COLUMN moderation_hidden boolean NOT NULL DEFAULT false,
  ADD COLUMN moderation_reason text,
  ADD COLUMN moderated_at timestamptz;
