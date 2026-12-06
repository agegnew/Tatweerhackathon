-- 0340 (BE-022 merchant offers / pricing eligibility, BE-025 after-visit online ordering; range 0340-0359).

-- Offers: management lists per business, and the pricing rules count capacity per offer version/checkout/payer.
CREATE INDEX offer_business_created ON offers(business_id, created_at DESC, id DESC);
CREATE INDEX offer_usage_version_status ON offer_usages(offer_version_id, status);
CREATE INDEX offer_usage_checkout ON offer_usages(checkout_id);
CREATE INDEX offer_usage_user ON offer_usages(user_id) WHERE user_id IS NOT NULL;
CREATE INDEX offer_usage_guest ON offer_usages(guest_session_id) WHERE guest_session_id IS NOT NULL;

-- Published offer terms are immutable by construction in OffersService: once a version is published it is never
-- rewritten; economic edits insert version n+1 (opened/paid checkouts and receipts keep the version they froze).

-- Online orders: per-branch remote fulfillment options (owned by the online-orders feature). Delivery coverage is
-- OPEN-LIVE (D-005): delivery is unavailable unless a branch row explicitly enables it, and its flat fee is
-- server-side configuration, never a client total. Without a row a sellable branch offers PICKUP only.
CREATE TABLE branch_fulfillment_options (
  branch_id uuid PRIMARY KEY,
  business_id uuid NOT NULL REFERENCES businesses(id),
  pickup_enabled boolean NOT NULL DEFAULT true,
  delivery_enabled boolean NOT NULL DEFAULT false,
  delivery_fee_minor bigint NOT NULL DEFAULT 0 CHECK (delivery_fee_minor >= 0 AND delivery_fee_minor <= 9000000000000),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  FOREIGN KEY (branch_id, business_id) REFERENCES branches(id, business_id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Payer-scoped lookups of online intents/quotes (acceptedQuoteId must belong to the same payer).
CREATE INDEX quote_user ON quotes(user_id) WHERE user_id IS NOT NULL;
CREATE INDEX quote_guest_session ON quotes(guest_session_id) WHERE guest_session_id IS NOT NULL;
