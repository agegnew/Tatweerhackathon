-- 0460 (BE-031 Liwa Box checkout and merchant child orders; range 0460-0479).
-- The reference schema (0001) already has quotes/checkouts with campaign columns, checkout_lines.campaign_product_id,
-- order_groups, orders.order_group_id and fulfillments.order_group_id. This migration adds the box reservation ledger
-- (exactly-once release/sale of campaign capacity, allocations and sponsor funding), the parent money columns, the
-- missing fulfillment modes and the lookup indexes the box flow relies on.

-- Fulfillment modes of a box (08 §8): the reference CHECK lacks consolidated pickup and declared split shipping.
DO $$
DECLARE
  c text;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
     WHERE conrelid = 'fulfillments'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%HUB_DELIVERY%'
  LOOP
    EXECUTE format('ALTER TABLE fulfillments DROP CONSTRAINT %I', c);
  END LOOP;
END
$$;
ALTER TABLE fulfillments ADD CONSTRAINT fulfillments_mode_check
  CHECK (mode IN ('HANDOVER','PICKUP','MERCHANT_DELIVERY','HUB_PICKUP','HUB_DELIVERY','SPLIT_SHIPPING'));
-- One parent fulfillment record per order group (the merchant children keep their own, one per order).
CREATE UNIQUE INDEX fulfillment_one_per_group ON fulfillments(order_group_id) WHERE order_group_id IS NOT NULL;

-- Order group (paid box parent): campaign/region scope for operator reads and the parent money composition.
-- No writer existed before BE-031, so the table is empty and the NOT NULL columns need no backfill.
ALTER TABLE order_groups
  ADD COLUMN campaign_id uuid NOT NULL REFERENCES campaigns(id),
  ADD COLUMN region_id uuid NOT NULL REFERENCES regions(id),
  ADD COLUMN quote_id uuid REFERENCES quotes(id),
  ADD COLUMN payment_attempt_id uuid NOT NULL REFERENCES payment_attempts(id),
  ADD COLUMN currency char(3) NOT NULL DEFAULT 'AED' CHECK (currency = 'AED'),
  ADD COLUMN merchandise_minor bigint NOT NULL CHECK (merchandise_minor >= 0),
  ADD COLUMN delivery_minor bigint NOT NULL DEFAULT 0 CHECK (delivery_minor >= 0),
  ADD COLUMN fee_minor bigint NOT NULL DEFAULT 0 CHECK (fee_minor >= 0),
  ADD COLUMN subsidy_minor bigint NOT NULL DEFAULT 0 CHECK (subsidy_minor >= 0);
ALTER TABLE order_groups ADD CONSTRAINT order_groups_total_composition
  CHECK (total_minor = merchandise_minor + delivery_minor + fee_minor);
ALTER TABLE order_groups ADD CONSTRAINT order_groups_one_buyer CHECK (num_nonnulls(customer_user_id, guest_session_id) <= 1);
CREATE INDEX order_groups_region_created ON order_groups(region_id, created_at DESC, id DESC);
CREATE INDEX order_groups_version ON order_groups(campaign_version_id);
CREATE INDEX order_groups_customer ON order_groups(customer_user_id) WHERE customer_user_id IS NOT NULL;
CREATE INDEX order_groups_guest ON order_groups(guest_session_id) WHERE guest_session_id IS NOT NULL;
CREATE INDEX orders_order_group ON orders(order_group_id) WHERE order_group_id IS NOT NULL;
CREATE INDEX checkout_lines_campaign_product ON checkout_lines(campaign_product_id) WHERE campaign_product_id IS NOT NULL;
CREATE INDEX quotes_campaign_version ON quotes(campaign_version_id) WHERE campaign_version_id IS NOT NULL;

-- Box reservation ledger: one row per BOX checkout. HELD while the checkout is payable; exactly one transition to
-- RELEASED (expired/cancelled: capacity, allocations and funding returned) or SOLD (paid: converted to sold/consumed).
-- The encrypted delivery address/contact lives here only while HELD; it moves to the parent fulfillment on payment
-- and is destroyed on release (data minimization, 14-SECURITY).
CREATE TABLE box_reservations (
  checkout_id uuid PRIMARY KEY REFERENCES checkouts(id),
  campaign_version_id uuid NOT NULL REFERENCES campaign_versions(id),
  quote_id uuid NOT NULL UNIQUE REFERENCES quotes(id),
  status text NOT NULL DEFAULT 'HELD' CHECK (status IN ('HELD','RELEASED','SOLD')),
  fulfillment_mode text NOT NULL CHECK (fulfillment_mode IN ('HUB_PICKUP','HUB_DELIVERY','SPLIT_SHIPPING')),
  address_encrypted bytea,
  contact_encrypted bytea,
  subsidy_minor bigint NOT NULL DEFAULT 0 CHECK (subsidy_minor >= 0),
  release_reason text CHECK (release_reason IN ('EXPIRED','CANCELLED')),
  released_at timestamptz,
  sold_at timestamptz,
  order_group_id uuid UNIQUE REFERENCES order_groups(id),
  CHECK ((status = 'HELD' AND released_at IS NULL AND sold_at IS NULL AND release_reason IS NULL AND order_group_id IS NULL)
      OR (status = 'RELEASED' AND released_at IS NOT NULL AND release_reason IS NOT NULL AND sold_at IS NULL AND order_group_id IS NULL)
      OR (status = 'SOLD' AND sold_at IS NOT NULL AND order_group_id IS NOT NULL AND released_at IS NULL)),
  CHECK (status = 'HELD' OR (address_encrypted IS NULL AND contact_encrypted IS NULL)),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX box_reservations_version_status ON box_reservations(campaign_version_id, status);

-- Sponsor subsidy reserved by one box per funding commitment (sum = box_reservations.subsidy_minor).
CREATE TABLE box_reservation_funding (
  checkout_id uuid NOT NULL REFERENCES box_reservations(checkout_id),
  campaign_funding_id uuid NOT NULL REFERENCES campaign_funding(id),
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  PRIMARY KEY (checkout_id, campaign_funding_id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX box_reservation_funding_funding ON box_reservation_funding(campaign_funding_id);
