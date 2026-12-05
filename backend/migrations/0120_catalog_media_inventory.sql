-- BE-006/BE-007/BE-008 (catalog workstream, range 0120-0139).
-- The reference schema has no place for a media moderation reason, bounded processing retries or the
-- inspected content facts, and no lookup indexes for reservations-by-checkout / variants-by-product.

ALTER TABLE media_assets
  ADD COLUMN status_reason text,
  ADD COLUMN content_sha256 text,
  ADD COLUMN width integer CHECK (width > 0),
  ADD COLUMN height integer CHECK (height > 0),
  ADD COLUMN upload_expires_at timestamptz,
  ADD COLUMN processing_attempts integer NOT NULL DEFAULT 0 CHECK (processing_attempts >= 0),
  ADD COLUMN processing_error text,
  ADD COLUMN next_processing_at timestamptz;

-- A public derivative exists only for an APPROVED image/video (never for documents).
ALTER TABLE media_assets ADD CONSTRAINT media_public_derivative_guard
  CHECK (approved_object_key IS NULL OR (status = 'APPROVED' AND kind IN ('IMAGE','VIDEO')));

CREATE INDEX media_processing_due ON media_assets(next_processing_at) WHERE status = 'PROCESSING';
CREATE INDEX media_pending_upload ON media_assets(upload_expires_at) WHERE status = 'PENDING_UPLOAD';
CREATE INDEX media_business ON media_assets(business_id, created_at DESC);

CREATE INDEX product_variant_product ON product_variants(product_id, created_at);
CREATE INDEX inventory_reservation_checkout ON inventory_reservations(checkout_id, status);
CREATE INDEX inventory_movement_inventory ON inventory_movements(inventory_id, created_at);

-- Inventory movements are append-only evidence (11-DATABASE-DESIGN §5): corrections are new movements.
CREATE FUNCTION inventory_movements_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'inventory_movements is append-only (% rejected)', TG_OP USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE TRIGGER inventory_movements_no_update_delete
  BEFORE UPDATE OR DELETE ON inventory_movements
  FOR EACH ROW EXECUTE FUNCTION inventory_movements_append_only();
