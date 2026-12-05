-- Liwa Community Platform: reference PostgreSQL/PostGIS schema, v1.0.
-- Documentation artifact, not a claim that migrations have been deployed.
-- Money: integer AED fils. UTC timestamptz. IDs: UUID.
-- App role must not own tables; isolate tenants through scoped services/queries.
-- Cross-row totals, state transitions, permissions and funding checks require
-- application transactions and tests described in docs/11-DATABASE-DESIGN.md.
-- Never use this schema to enable a real-money wallet by itself.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS postgis;

-- Identity/community: Regional administrative scope and local-day timezone
CREATE TABLE regions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  name_en text NOT NULL,
  name_ar text,
  timezone text NOT NULL DEFAULT 'Asia/Dubai',
  currency char(3) NOT NULL DEFAULT 'AED' CHECK (currency = 'AED'),
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','INACTIVE')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Identity/community: Account without global merchant role flags
CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  display_name text NOT NULL,
  locale text NOT NULL DEFAULT 'en' CHECK (locale IN ('en','ar')),
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','SUSPENDED','DELETION_PENDING','ANONYMIZED')),
  terms_version text NOT NULL,
  terms_accepted_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Identity/community: Verified identifiers; normalized uniqueness survives login method differences
CREATE TABLE user_identities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  kind text NOT NULL CHECK (kind IN ('PHONE','EMAIL')),
  normalized_identifier text NOT NULL,
  verified_at timestamptz NOT NULL,
  UNIQUE(kind, normalized_identifier),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Identity/community: Hashed OTP, retries, expiry and purpose; no plaintext code
CREATE TABLE otp_challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  identifier_hash text NOT NULL,
  destination_encrypted bytea NOT NULL,
  purpose text NOT NULL CHECK (purpose IN ('LOGIN','LINK_IDENTITY','STEP_UP')),
  initiating_user_id uuid REFERENCES users(id),
  initiating_session_id uuid,
  code_hash text NOT NULL,
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  max_attempts integer NOT NULL DEFAULT 5 CHECK (max_attempts > 0),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  provider_reference text,
  CHECK (attempt_count <= max_attempts),
  CHECK ((purpose = 'LOGIN') OR (initiating_user_id IS NOT NULL AND initiating_session_id IS NOT NULL)),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Identity/community: Hashed opaque authenticated or guest sessions
CREATE TABLE sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES users(id),
  token_hash text NOT NULL UNIQUE,
  session_kind text NOT NULL CHECK (session_kind IN ('USER','GUEST')),
  csrf_secret_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  CHECK ((session_kind = 'USER' AND user_id IS NOT NULL) OR (session_kind = 'GUEST' AND user_id IS NULL)),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Identity/community: Regional admin authorization; explicit permissions
CREATE TABLE region_memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  region_id uuid NOT NULL REFERENCES regions(id),
  user_id uuid NOT NULL REFERENCES users(id),
  role text NOT NULL CHECK (role IN ('COMMUNITY_ADMIN','REVIEWER','SUPPORT','ANALYST')),
  permissions text[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','REVOKED')),
  UNIQUE(region_id,user_id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Identity/community: Narrow platform operator grants with auditable assignment
CREATE TABLE platform_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  role text NOT NULL CHECK (role IN ('PLATFORM_ADMIN','SECURITY_OPERATOR','SUPPORT_OPERATOR')),
  assigned_by uuid REFERENCES users(id),
  reason text NOT NULL,
  revoked_at timestamptz,
  UNIQUE(user_id,role),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Identity/community: Business identity, owner and verification state
CREATE TABLE businesses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  region_id uuid NOT NULL REFERENCES regions(id),
  owner_user_id uuid NOT NULL REFERENCES users(id),
  slug text NOT NULL UNIQUE,
  name_en text NOT NULL,
  name_ar text,
  description_en text NOT NULL DEFAULT '',
  description_ar text,
  category text NOT NULL,
  public_contact jsonb NOT NULL DEFAULT '{}',
  logo_media_id uuid,
  cover_media_id uuid,
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','PENDING_REVIEW','VERIFIED','REJECTED','SUSPENDED','ARCHIVED')),
  verification_version integer NOT NULL DEFAULT 0 CHECK (verification_version >= 0),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Identity/community: Private evidence references and reviewer decision
CREATE TABLE business_verifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id),
  submitted_by uuid NOT NULL REFERENCES users(id),
  evidence_refs jsonb NOT NULL DEFAULT '[]',
  status text NOT NULL CHECK (status IN ('SUBMITTED','APPROVED','REJECTED','NEEDS_INFORMATION')),
  reviewed_by uuid REFERENCES users(id),
  reason text,
  reviewed_at timestamptz,
  CHECK (reviewed_by IS NULL OR reviewed_by <> submitted_by),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Identity/community: Business-scoped membership; role does not cross business boundaries
CREATE TABLE business_memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id),
  user_id uuid NOT NULL REFERENCES users(id),
  role text NOT NULL CHECK (role IN ('OWNER','MANAGER','STAFF')),
  permissions text[] NOT NULL DEFAULT '{}',
  all_branches boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','REVOKED')),
  UNIQUE(business_id,user_id),
  UNIQUE(id,business_id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Identity/community: Expiring owner-approved employee invitation
CREATE TABLE membership_invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id),
  invited_by uuid NOT NULL REFERENCES users(id),
  destination_hash text NOT NULL,
  destination_encrypted bytea NOT NULL,
  token_hash text NOT NULL UNIQUE,
  role text NOT NULL CHECK (role IN ('MANAGER','STAFF')),
  permissions text[] NOT NULL DEFAULT '{}',
  branch_ids uuid[] NOT NULL DEFAULT '{}',
  expires_at timestamptz NOT NULL,
  accepted_by uuid REFERENCES users(id),
  accepted_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Identity/community: Published pickup/stall locations; private residence not required
CREATE TABLE branches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id),
  region_id uuid NOT NULL REFERENCES regions(id),
  name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('PERMANENT','TEMPORARY','PICKUP')),
  public_address text NOT NULL,
  location geography(Point,4326) NOT NULL,
  timezone text NOT NULL DEFAULT 'Asia/Dubai',
  valid_from timestamptz,
  valid_until timestamptz,
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','HIDDEN','CLOSED')),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  UNIQUE(id,business_id),
  CHECK (valid_until IS NULL OR valid_from IS NULL OR valid_until > valid_from),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX branches_location_gist ON branches USING gist(location);

-- Identity/community: Local recurring open intervals; overnight interval represented explicitly
CREATE TABLE branch_hours (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id uuid NOT NULL REFERENCES branches(id),
  weekday smallint NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  opens_local time NOT NULL,
  closes_local time NOT NULL,
  closes_next_day boolean NOT NULL DEFAULT false,
  UNIQUE(branch_id,weekday,opens_local),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Identity/community: Local-date closures and override open intervals
CREATE TABLE branch_exceptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id uuid NOT NULL REFERENCES branches(id),
  local_date date NOT NULL,
  closed boolean NOT NULL DEFAULT true,
  intervals jsonb NOT NULL DEFAULT '[]',
  reason text,
  UNIQUE(branch_id,local_date),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Identity/community: Explicit employee branch grants within the same business
CREATE TABLE membership_branches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  membership_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  business_id uuid NOT NULL REFERENCES businesses(id),
  FOREIGN KEY(membership_id,business_id) REFERENCES business_memberships(id,business_id),
  FOREIGN KEY(branch_id,business_id) REFERENCES branches(id,business_id),
  UNIQUE(membership_id,branch_id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Catalog/content: Private originals, approved derivative and processing state
CREATE TABLE media_assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid REFERENCES businesses(id),
  region_id uuid NOT NULL REFERENCES regions(id),
  uploaded_by uuid NOT NULL REFERENCES users(id),
  kind text NOT NULL CHECK (kind IN ('IMAGE','VIDEO','DOCUMENT')),
  object_key text NOT NULL UNIQUE,
  approved_object_key text,
  mime_type text NOT NULL,
  size_bytes bigint NOT NULL CHECK (size_bytes > 0),
  duration_seconds integer CHECK (duration_seconds > 0),
  status text NOT NULL DEFAULT 'PENDING_UPLOAD' CHECK (status IN ('PENDING_UPLOAD','PROCESSING','APPROVED','REJECTED','QUARANTINED')),
  alt_text_en text,
  alt_text_ar text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Catalog/content: Merchant-owned product catalog; archive instead of destroying sold history
CREATE TABLE products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id),
  name_en text NOT NULL,
  name_ar text,
  description_en text NOT NULL DEFAULT '',
  description_ar text,
  category text NOT NULL,
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','ACTIVE','ARCHIVED')),
  attributes jsonb NOT NULL DEFAULT '{}',
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  UNIQUE(id,business_id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Catalog/content: Ordered media associations; application checks asset ownership
CREATE TABLE product_media (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES products(id),
  media_id uuid NOT NULL REFERENCES media_assets(id),
  sort_order integer NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
  UNIQUE(product_id,media_id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Catalog/content: Sellable SKU and current inclusive unit price
CREATE TABLE product_variants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id),
  product_id uuid NOT NULL,
  sku text NOT NULL,
  label text NOT NULL,
  price_minor bigint NOT NULL CHECK (price_minor >= 0 AND price_minor <= 9000000000000),
  currency char(3) NOT NULL DEFAULT 'AED' CHECK (currency = 'AED'),
  tax_code text,
  unit text NOT NULL DEFAULT 'item',
  attributes jsonb NOT NULL DEFAULT '{}',
  active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  FOREIGN KEY(product_id,business_id) REFERENCES products(id,business_id),
  UNIQUE(business_id,sku),
  UNIQUE(id,business_id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Catalog/content: Physical on-hand and temporary reserved quantities per branch SKU
CREATE TABLE inventory_balances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id),
  branch_id uuid NOT NULL,
  variant_id uuid NOT NULL,
  on_hand integer NOT NULL DEFAULT 0 CHECK (on_hand >= 0),
  reserved integer NOT NULL DEFAULT 0 CHECK (reserved >= 0 AND reserved <= on_hand),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  FOREIGN KEY(branch_id,business_id) REFERENCES branches(id,business_id),
  FOREIGN KEY(variant_id,business_id) REFERENCES product_variants(id,business_id),
  UNIQUE(branch_id,variant_id),
  UNIQUE(id,business_id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Catalog/content: Append-only sale, return and count adjustments
CREATE TABLE inventory_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  inventory_id uuid NOT NULL REFERENCES inventory_balances(id),
  actor_user_id uuid REFERENCES users(id),
  kind text NOT NULL CHECK (kind IN ('INITIAL','ADJUSTMENT','SALE','RETURN','DAMAGE')),
  quantity_delta integer NOT NULL CHECK (quantity_delta <> 0),
  source_key text NOT NULL UNIQUE,
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Promotions: Merchant offer identity; published rules versioned separately
CREATE TABLE offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id),
  title_en text NOT NULL,
  title_ar text,
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','PUBLISHED','PAUSED','ENDED','ARCHIVED')),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Promotions: Immutable accepted offer economics and eligibility
CREATE TABLE offer_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  offer_id uuid NOT NULL REFERENCES offers(id),
  version integer NOT NULL CHECK (version > 0),
  kind text NOT NULL CHECK (kind IN ('PERCENT','FIXED','BOGO','BUNDLE','PASSPORT','RETURNING_CUSTOMER')),
  rules jsonb NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  max_redemptions integer NOT NULL CHECK (max_redemptions > 0),
  per_customer_limit integer NOT NULL CHECK (per_customer_limit > 0),
  published_at timestamptz,
  UNIQUE(offer_id,version),
  CHECK (ends_at > starts_at),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Campaigns: Regional opt-in community campaign identity
CREATE TABLE campaigns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  region_id uuid NOT NULL REFERENCES regions(id),
  created_by uuid NOT NULL REFERENCES users(id),
  name_en text NOT NULL,
  name_ar text,
  kind text NOT NULL CHECK (kind IN ('BOX','CHALLENGE','RETURN_EVENT','PROMOTION')),
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','INVITING','READY','PUBLISHED','PAUSED','ENDED','CANCELLED')),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Campaigns: Immutable box constraints, fulfillment plan and budget assumptions
CREATE TABLE campaign_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id uuid NOT NULL REFERENCES campaigns(id),
  version integer NOT NULL CHECK (version > 0),
  price_minor bigint CHECK (price_minor >= 0),
  item_count integer CHECK (item_count > 0),
  max_boxes integer CHECK (max_boxes > 0),
  rules jsonb NOT NULL,
  fulfillment_plan jsonb NOT NULL,
  cost_policy jsonb NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  published_at timestamptz,
  UNIQUE(campaign_id,version),
  CHECK (ends_at > starts_at),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Campaigns: Merchant acceptance of one exact campaign version
CREATE TABLE campaign_participations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_version_id uuid NOT NULL REFERENCES campaign_versions(id),
  business_id uuid NOT NULL REFERENCES businesses(id),
  status text NOT NULL DEFAULT 'INVITED' CHECK (status IN ('INVITED','PROPOSED','ACCEPTED','DECLINED','WITHDRAWN')),
  accepted_by uuid REFERENCES users(id),
  accepted_at timestamptz,
  terms_hash text,
  UNIQUE(campaign_version_id,business_id),
  UNIQUE(id,business_id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Campaigns: Agreed eligible SKU quantity cap and fixed payout; not a blind catalog discount
CREATE TABLE campaign_products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  participation_id uuid NOT NULL,
  business_id uuid NOT NULL REFERENCES businesses(id),
  variant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  payout_per_unit_minor bigint NOT NULL CHECK (payout_per_unit_minor >= 0),
  reference_price_minor bigint NOT NULL CHECK (reference_price_minor > 0),
  allocated_quantity integer NOT NULL CHECK (allocated_quantity >= 0),
  reserved_quantity integer NOT NULL DEFAULT 0 CHECK (reserved_quantity >= 0),
  sold_quantity integer NOT NULL DEFAULT 0 CHECK (sold_quantity >= 0),
  max_per_box integer NOT NULL DEFAULT 1 CHECK (max_per_box > 0),
  active boolean NOT NULL DEFAULT true,
  FOREIGN KEY(participation_id,business_id) REFERENCES campaign_participations(id,business_id),
  FOREIGN KEY(variant_id,business_id) REFERENCES product_variants(id,business_id),
  FOREIGN KEY(branch_id,business_id) REFERENCES branches(id,business_id),
  UNIQUE(participation_id,variant_id,branch_id),
  CHECK (reserved_quantity + sold_quantity <= allocated_quantity),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Campaigns: Committed sponsor budget; no implied unfunded platform subsidy
CREATE TABLE campaign_funding (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_version_id uuid NOT NULL REFERENCES campaign_versions(id),
  funder_name text NOT NULL,
  commitment_reference text NOT NULL,
  committed_minor bigint NOT NULL CHECK (committed_minor >= 0),
  reserved_minor bigint NOT NULL DEFAULT 0 CHECK (reserved_minor >= 0),
  consumed_minor bigint NOT NULL DEFAULT 0 CHECK (consumed_minor >= 0),
  is_simulated boolean NOT NULL DEFAULT true,
  CHECK (reserved_minor + consumed_minor <= committed_minor),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Campaigns: Named authenticated fulfillment operators; displayed company name is not authority
CREATE TABLE campaign_operator_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_version_id uuid NOT NULL REFERENCES campaign_versions(id),
  user_id uuid NOT NULL REFERENCES users(id),
  granted_by uuid NOT NULL REFERENCES users(id),
  permissions text[] NOT NULL DEFAULT '{fulfillment.read,fulfillment.operate}',
  revoked_at timestamptz,
  UNIQUE(campaign_version_id,user_id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Campaigns: Atomic per-campaign version capacity and validation proof metadata
CREATE TABLE campaign_capacity (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_version_id uuid NOT NULL UNIQUE REFERENCES campaign_versions(id),
  reserved_boxes integer NOT NULL DEFAULT 0 CHECK (reserved_boxes >= 0),
  sold_boxes integer NOT NULL DEFAULT 0 CHECK (sold_boxes >= 0),
  cost_upper_bound_minor bigint CHECK (cost_upper_bound_minor >= 0),
  proof_input_hash text,
  validated_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Commerce: Expiring server-calculated immutable quote; offers and taxes snapshotted
CREATE TABLE quotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  region_id uuid NOT NULL REFERENCES regions(id),
  business_id uuid REFERENCES businesses(id),
  campaign_version_id uuid REFERENCES campaign_versions(id),
  user_id uuid REFERENCES users(id),
  guest_session_id uuid REFERENCES sessions(id),
  currency char(3) NOT NULL DEFAULT 'AED' CHECK (currency = 'AED'),
  subtotal_minor bigint NOT NULL CHECK (subtotal_minor >= 0),
  discount_minor bigint NOT NULL DEFAULT 0 CHECK (discount_minor >= 0 AND discount_minor <= subtotal_minor),
  delivery_minor bigint NOT NULL DEFAULT 0 CHECK (delivery_minor >= 0),
  fee_minor bigint NOT NULL DEFAULT 0 CHECK (fee_minor >= 0),
  tax_included_minor bigint NOT NULL DEFAULT 0 CHECK (tax_included_minor >= 0),
  total_minor bigint NOT NULL CHECK (total_minor >= 0),
  snapshot jsonb NOT NULL,
  expires_at timestamptz NOT NULL,
  CHECK (num_nonnulls(business_id,campaign_version_id) = 1),
  CHECK (total_minor = subtotal_minor - discount_minor + delivery_minor + fee_minor),
  CHECK (tax_included_minor <= total_minor),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Commerce: Authoritative checkout lifecycle; payment fact is never rewritten by refund
CREATE TABLE checkouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  region_id uuid NOT NULL REFERENCES regions(id),
  business_id uuid REFERENCES businesses(id),
  branch_id uuid REFERENCES branches(id),
  campaign_version_id uuid REFERENCES campaign_versions(id),
  quote_id uuid REFERENCES quotes(id),
  source text NOT NULL CHECK (source IN ('IN_STORE','ONLINE','BOX')),
  created_by uuid REFERENCES users(id),
  payer_user_id uuid REFERENCES users(id),
  payer_guest_session_id uuid REFERENCES sessions(id),
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','OPEN','PAYMENT_PENDING','PAID','CANCELLED','EXPIRED')),
  currency char(3) NOT NULL DEFAULT 'AED' CHECK (currency = 'AED'),
  total_minor bigint NOT NULL DEFAULT 0 CHECK (total_minor >= 0),
  snapshot jsonb NOT NULL DEFAULT '{}',
  reservation_expires_at timestamptz,
  opened_at timestamptz,
  paid_at timestamptz,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  CHECK ((source = 'BOX' AND campaign_version_id IS NOT NULL AND business_id IS NULL) OR (source IN ('IN_STORE','ONLINE') AND business_id IS NOT NULL AND campaign_version_id IS NULL)),
  CHECK (num_nonnulls(payer_user_id,payer_guest_session_id) <= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Commerce: Immutable priced sale rows; sold business independent from parent box
CREATE TABLE checkout_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  checkout_id uuid NOT NULL REFERENCES checkouts(id),
  business_id uuid NOT NULL REFERENCES businesses(id),
  branch_id uuid NOT NULL,
  variant_id uuid NOT NULL,
  campaign_product_id uuid REFERENCES campaign_products(id),
  quantity integer NOT NULL CHECK (quantity > 0),
  unit_price_minor bigint NOT NULL CHECK (unit_price_minor >= 0),
  discount_minor bigint NOT NULL DEFAULT 0 CHECK (discount_minor >= 0),
  paid_allocation_minor bigint NOT NULL CHECK (paid_allocation_minor >= 0),
  tax_included_minor bigint NOT NULL DEFAULT 0 CHECK (tax_included_minor >= 0),
  snapshot jsonb NOT NULL,
  FOREIGN KEY(branch_id,business_id) REFERENCES branches(id,business_id),
  FOREIGN KEY(variant_id,business_id) REFERENCES product_variants(id,business_id),
  CHECK (discount_minor <= unit_price_minor * quantity),
  CHECK (tax_included_minor <= paid_allocation_minor),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Commerce: Idempotent checkout stock holds and release/consumption lifecycle
CREATE TABLE inventory_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  checkout_id uuid NOT NULL REFERENCES checkouts(id),
  checkout_line_id uuid NOT NULL UNIQUE REFERENCES checkout_lines(id),
  inventory_id uuid NOT NULL REFERENCES inventory_balances(id),
  quantity integer NOT NULL CHECK (quantity > 0),
  status text NOT NULL CHECK (status IN ('HELD','CONSUMED','RELEASED','EXPIRED')),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Commerce: QR secret hash; repeated views allowed, one payer binding
CREATE TABLE checkout_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  checkout_id uuid NOT NULL REFERENCES checkouts(id),
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  claimed_by_session_id uuid REFERENCES sessions(id),
  claimed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Payments: Local payment identity, provider reference and assurance class
CREATE TABLE payment_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  checkout_id uuid NOT NULL REFERENCES checkouts(id),
  method text NOT NULL CHECK (method IN ('CASH','EXTERNAL_CARD','PROVIDER_CARD','APPLE_PAY','GOOGLE_PAY','DEMO_WALLET')),
  provider text NOT NULL,
  provider_reference text,
  provider_idempotency_key text NOT NULL UNIQUE,
  status text NOT NULL CHECK (status IN ('CREATED','PENDING','SUCCEEDED','FAILED','CANCELLED','REFUND_PENDING','PARTIALLY_REFUNDED','REFUNDED')),
  assurance text NOT NULL CHECK (assurance IN ('MERCHANT_CONFIRMED','PROVIDER_VERIFIED','SIMULATED')),
  amount_minor bigint NOT NULL CHECK (amount_minor >= 0),
  currency char(3) NOT NULL DEFAULT 'AED' CHECK (currency = 'AED'),
  confirmed_by uuid REFERENCES users(id),
  manual_reference text,
  captured_at timestamptz,
  applied_to_checkout boolean NOT NULL DEFAULT false,
  is_simulated boolean NOT NULL DEFAULT false,
  UNIQUE(provider,provider_reference),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX payment_one_active_attempt ON payment_attempts(checkout_id) WHERE status IN ('CREATED','PENDING');

CREATE UNIQUE INDEX payment_one_applied_attempt ON payment_attempts(checkout_id) WHERE applied_to_checkout;

-- Payments: Verified webhook inbox, deduplicated by provider event identity
CREATE TABLE provider_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL,
  event_id text NOT NULL,
  event_type text NOT NULL,
  payload_encrypted bytea NOT NULL,
  payload_hash text NOT NULL,
  signature_verified boolean NOT NULL CHECK (signature_verified),
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  status text NOT NULL DEFAULT 'RECEIVED' CHECK (status IN ('RECEIVED','PROCESSED','RETRY','QUARANTINED')),
  UNIQUE(provider,event_id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Orders: Paid community purchase parent and fulfillment policy
CREATE TABLE order_groups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  checkout_id uuid NOT NULL UNIQUE REFERENCES checkouts(id),
  campaign_version_id uuid NOT NULL REFERENCES campaign_versions(id),
  customer_user_id uuid REFERENCES users(id),
  guest_session_id uuid REFERENCES sessions(id),
  total_minor bigint NOT NULL CHECK (total_minor >= 0),
  fulfillment_snapshot jsonb NOT NULL,
  reference text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Orders: Paid merchant order; refund and dispute status tracked separately
CREATE TABLE orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  checkout_id uuid NOT NULL REFERENCES checkouts(id),
  order_group_id uuid REFERENCES order_groups(id),
  business_id uuid NOT NULL REFERENCES businesses(id),
  branch_id uuid NOT NULL,
  customer_user_id uuid REFERENCES users(id),
  guest_session_id uuid REFERENCES sessions(id),
  reference text NOT NULL UNIQUE,
  channel text NOT NULL CHECK (channel IN ('IN_STORE','ONLINE','BOX')),
  status text NOT NULL DEFAULT 'CONFIRMED' CHECK (status IN ('CONFIRMED','PREPARING','READY','SHIPPED','COMPLETED','CANCELLED')),
  financial_status text NOT NULL DEFAULT 'PAID' CHECK (financial_status IN ('PAID','REFUND_PENDING','PARTIALLY_REFUNDED','REFUNDED','DISPUTED')),
  currency char(3) NOT NULL DEFAULT 'AED' CHECK (currency = 'AED'),
  merchandise_minor bigint NOT NULL CHECK (merchandise_minor >= 0),
  delivery_minor bigint NOT NULL DEFAULT 0 CHECK (delivery_minor >= 0),
  fee_minor bigint NOT NULL DEFAULT 0 CHECK (fee_minor >= 0),
  tax_included_minor bigint NOT NULL DEFAULT 0 CHECK (tax_included_minor >= 0),
  total_minor bigint NOT NULL CHECK (total_minor >= 0),
  completed_at timestamptz,
  assurance text NOT NULL CHECK (assurance IN ('MERCHANT_CONFIRMED','PROVIDER_VERIFIED','SIMULATED')),
  terms_snapshot jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  FOREIGN KEY(branch_id,business_id) REFERENCES branches(id,business_id),
  UNIQUE(checkout_id,business_id),
  UNIQUE(id,business_id),
  UNIQUE(id,business_id,customer_user_id),
  CHECK (total_minor = merchandise_minor + delivery_minor + fee_minor),
  CHECK (tax_included_minor <= total_minor),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Orders: Receipt snapshots and deterministic paid allocation for refunds
CREATE TABLE order_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES orders(id),
  checkout_line_id uuid NOT NULL UNIQUE REFERENCES checkout_lines(id),
  variant_id uuid NOT NULL REFERENCES product_variants(id),
  quantity integer NOT NULL CHECK (quantity > 0),
  paid_minor bigint NOT NULL CHECK (paid_minor >= 0),
  tax_included_minor bigint NOT NULL DEFAULT 0 CHECK (tax_included_minor >= 0),
  merchant_payout_minor bigint CHECK (merchant_payout_minor >= 0),
  snapshot jsonb NOT NULL,
  CHECK (tax_included_minor <= paid_minor),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Orders: Merchant child share of one captured checkout payment
CREATE TABLE order_payment_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_attempt_id uuid NOT NULL REFERENCES payment_attempts(id),
  order_id uuid NOT NULL UNIQUE REFERENCES orders(id),
  amount_minor bigint NOT NULL CHECK (amount_minor >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Orders: Append-only fulfillment evidence and actor
CREATE TABLE order_status_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES orders(id),
  actor_user_id uuid REFERENCES users(id),
  from_status text,
  to_status text NOT NULL,
  source_key text NOT NULL UNIQUE,
  evidence jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Orders: Carrier/pickup handover evidence; address encrypted and minimally shared
CREATE TABLE fulfillments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid REFERENCES orders(id),
  order_group_id uuid REFERENCES order_groups(id),
  mode text NOT NULL CHECK (mode IN ('HANDOVER','PICKUP','MERCHANT_DELIVERY','HUB_DELIVERY')),
  status text NOT NULL CHECK (status IN ('PENDING','PREPARING','READY','SHIPPED','DELIVERED','FAILED','RETURNED')),
  address_encrypted bytea,
  contact_encrypted bytea,
  carrier_reference text,
  pickup_token_hash text,
  delivered_at timestamptz,
  evidence jsonb NOT NULL DEFAULT '{}',
  CHECK (num_nonnulls(order_id,order_group_id) = 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Orders: Separate one-time claim proof, never raw order ID authorization
CREATE TABLE receipt_claims (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  checkout_id uuid NOT NULL REFERENCES checkouts(id),
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  claimed_by uuid REFERENCES users(id),
  claimed_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Payments: Amount reservation then confirmed refund; supports unapplied late capture without fake order
CREATE TABLE refunds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid REFERENCES orders(id),
  payment_attempt_id uuid NOT NULL REFERENCES payment_attempts(id),
  refund_scope text NOT NULL DEFAULT 'ORDER' CHECK (refund_scope IN ('ORDER','UNAPPLIED_CAPTURE')),
  requested_by uuid NOT NULL REFERENCES users(id),
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  status text NOT NULL CHECK (status IN ('REQUESTED','PENDING','SUCCEEDED','FAILED','CANCELLED')),
  reason text NOT NULL,
  provider_reference text,
  source_key text NOT NULL UNIQUE,
  confirmed_at timestamptz,
  restock_policy text NOT NULL DEFAULT 'INSPECT' CHECK (restock_policy IN ('NONE','INSPECT','RESTOCK')),
  manual_return_reference text,
  manual_return_confirmed_by uuid REFERENCES users(id),
  CHECK ((refund_scope='ORDER' AND order_id IS NOT NULL) OR (refund_scope='UNAPPLIED_CAPTURE' AND order_id IS NULL)),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Payments: Confirmed refundable line allocation and quantity
CREATE TABLE refund_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  refund_id uuid NOT NULL REFERENCES refunds(id),
  order_line_id uuid REFERENCES order_lines(id),
  kind text NOT NULL CHECK (kind IN ('MERCHANDISE','DELIVERY','FEE')),
  quantity integer CHECK (quantity > 0),
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  CHECK ((kind = 'MERCHANDISE' AND order_line_id IS NOT NULL) OR (kind <> 'MERCHANDISE' AND order_line_id IS NULL)),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Payments: Late success, amount mismatch or uncertain provider outcome
CREATE TABLE reconciliation_cases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  checkout_id uuid NOT NULL REFERENCES checkouts(id),
  payment_attempt_id uuid REFERENCES payment_attempts(id),
  kind text NOT NULL,
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','INVESTIGATING','RESOLVED')),
  assigned_to uuid REFERENCES users(id),
  evidence jsonb NOT NULL,
  resolution text,
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Promotions: Reserved and confirmed promotion usage with stable deduplication
CREATE TABLE offer_usages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  offer_version_id uuid NOT NULL REFERENCES offer_versions(id),
  checkout_id uuid NOT NULL REFERENCES checkouts(id),
  user_id uuid REFERENCES users(id),
  guest_session_id uuid REFERENCES sessions(id),
  status text NOT NULL CHECK (status IN ('RESERVED','APPLIED','RELEASED','REVERSED')),
  discount_minor bigint NOT NULL CHECK (discount_minor >= 0),
  expires_at timestamptz,
  UNIQUE(offer_version_id,checkout_id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Passport: Region collection and default stamp policy
CREATE TABLE passport_programs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  region_id uuid NOT NULL REFERENCES regions(id),
  name_en text NOT NULL,
  name_ar text,
  policy_version integer NOT NULL DEFAULT 1 CHECK (policy_version > 0),
  policy jsonb NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Passport: Persistent authenticated customer collection
CREATE TABLE passports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  program_id uuid NOT NULL REFERENCES passport_programs(id),
  UNIQUE(user_id,program_id),
  UNIQUE(id,user_id,program_id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Passport: Short-lived on-site proof token, not location-only proof
CREATE TABLE visit_challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id uuid NOT NULL REFERENCES branches(id),
  issued_by uuid NOT NULL REFERENCES users(id),
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Passport: Customer-issued single-use pairing token for an observed visit or experience
CREATE TABLE visitor_proofs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  purpose text NOT NULL CHECK (purpose IN ('VISIT','EXPERIENCE')),
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Passport: Staff-verified visit and local-day uniqueness
CREATE TABLE visit_checkins (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  branch_id uuid NOT NULL REFERENCES branches(id),
  local_date date NOT NULL,
  visit_challenge_id uuid REFERENCES visit_challenges(id),
  confirmed_by uuid REFERENCES users(id),
  proof_kind text NOT NULL CHECK (proof_kind IN ('STAFF_CHALLENGE','STAFF_CONFIRMATION')),
  status text NOT NULL DEFAULT 'PENDING_CONFIRMATION' CHECK (status IN ('PENDING_CONFIRMATION','CONFIRMED','REJECTED')),
  UNIQUE(user_id,branch_id,local_date),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Passport: Staff-recorded participation in an actual named local experience
CREATE TABLE experience_attendances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  business_id uuid NOT NULL REFERENCES businesses(id),
  branch_id uuid NOT NULL REFERENCES branches(id),
  experience_key text NOT NULL,
  occurrence_key text NOT NULL,
  confirmed_by uuid NOT NULL REFERENCES users(id),
  evidence jsonb NOT NULL DEFAULT '{}',
  UNIQUE(user_id,experience_key,occurrence_key),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Passport: Append-only award with reversal state and unique source evidence
CREATE TABLE stamps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  passport_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES users(id),
  program_id uuid NOT NULL REFERENCES passport_programs(id),
  business_id uuid NOT NULL REFERENCES businesses(id),
  order_id uuid REFERENCES orders(id),
  visit_checkin_id uuid REFERENCES visit_checkins(id),
  experience_attendance_id uuid REFERENCES experience_attendances(id),
  kind text NOT NULL CHECK (kind IN ('PURCHASE','VISIT','EXPERIENCE')),
  channel text NOT NULL CHECK (channel IN ('IN_STORE','ONLINE','BOX','VISIT','EXPERIENCE')),
  assurance text NOT NULL CHECK (assurance IN ('MERCHANT_CONFIRMED','PROVIDER_VERIFIED','SIMULATED')),
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','REVERSED')),
  qualifying_net_minor bigint CHECK (qualifying_net_minor >= 0),
  rule_snapshot jsonb NOT NULL,
  awarded_at timestamptz NOT NULL DEFAULT now(),
  reversed_at timestamptz,
  reversal_reason text,
  FOREIGN KEY(passport_id,user_id,program_id) REFERENCES passports(id,user_id,program_id),
  FOREIGN KEY(order_id,business_id,user_id) REFERENCES orders(id,business_id,customer_user_id),
  CHECK (num_nonnulls(order_id,visit_checkin_id,experience_attendance_id) = 1),
  CHECK ((kind='PURCHASE' AND order_id IS NOT NULL) OR (kind='VISIT' AND visit_checkin_id IS NOT NULL) OR (kind='EXPERIENCE' AND experience_attendance_id IS NOT NULL)),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX stamp_unique_order ON stamps(program_id,order_id) WHERE order_id IS NOT NULL;

CREATE UNIQUE INDEX stamp_unique_visit ON stamps(user_id,program_id,visit_checkin_id) WHERE visit_checkin_id IS NOT NULL;

CREATE UNIQUE INDEX stamp_unique_experience ON stamps(user_id,program_id,experience_attendance_id) WHERE experience_attendance_id IS NOT NULL;

-- Passport: Versioned merchant/regional exploration or purchase rules
CREATE TABLE challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  program_id uuid NOT NULL REFERENCES passport_programs(id),
  business_id uuid REFERENCES businesses(id),
  campaign_version_id uuid REFERENCES campaign_versions(id),
  title_en text NOT NULL,
  title_ar text,
  version integer NOT NULL CHECK (version > 0),
  rules jsonb NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  status text NOT NULL CHECK (status IN ('DRAFT','PUBLISHED','PAUSED','ENDED')),
  CHECK (ends_at > starts_at),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Passport: Rebuildable materialized progress; not primary evidence
CREATE TABLE challenge_progress (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  challenge_id uuid NOT NULL REFERENCES challenges(id),
  user_id uuid NOT NULL REFERENCES users(id),
  qualifying_count integer NOT NULL DEFAULT 0 CHECK (qualifying_count >= 0),
  completed_at timestamptz,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  UNIQUE(challenge_id,user_id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Passport: Distinct stamps contributing to a challenge
CREATE TABLE challenge_evidence (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  challenge_id uuid NOT NULL REFERENCES challenges(id),
  user_id uuid NOT NULL REFERENCES users(id),
  stamp_id uuid NOT NULL REFERENCES stamps(id),
  active boolean NOT NULL DEFAULT true,
  UNIQUE(challenge_id,user_id,stamp_id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Rewards: Issuer-funded immutable reward terms and bounded capacity
CREATE TABLE reward_definitions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid REFERENCES businesses(id),
  campaign_version_id uuid REFERENCES campaign_versions(id),
  challenge_id uuid REFERENCES challenges(id),
  title_en text NOT NULL,
  title_ar text,
  kind text NOT NULL CHECK (kind IN ('DISCOUNT','PRODUCT','EXPERIENCE')),
  terms jsonb NOT NULL,
  quantity_cap integer NOT NULL CHECK (quantity_cap > 0),
  issued_count integer NOT NULL DEFAULT 0 CHECK (issued_count >= 0),
  funding_reference text NOT NULL,
  valid_until timestamptz NOT NULL,
  status text NOT NULL CHECK (status IN ('DRAFT','ACTIVE','PAUSED','ENDED')),
  CHECK (num_nonnulls(business_id,campaign_version_id) = 1),
  CHECK (issued_count <= quantity_cap),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Rewards: Individual entitlement distinct from wallet money
CREATE TABLE reward_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reward_definition_id uuid NOT NULL REFERENCES reward_definitions(id),
  user_id uuid NOT NULL REFERENCES users(id),
  source_key text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'AVAILABLE' CHECK (status IN ('AVAILABLE','RESERVED','REDEEMED','EXPIRED','REVOKED')),
  terms_snapshot jsonb NOT NULL,
  expires_at timestamptz NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Rewards: Evidence dependencies for refund-driven entitlement re-evaluation
CREATE TABLE reward_grant_evidence (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reward_grant_id uuid NOT NULL REFERENCES reward_grants(id),
  stamp_id uuid NOT NULL REFERENCES stamps(id),
  UNIQUE(reward_grant_id,stamp_id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Rewards: Expiring single-use redemption reserved before merchant confirmation
CREATE TABLE reward_redemptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reward_grant_id uuid NOT NULL REFERENCES reward_grants(id),
  business_id uuid NOT NULL REFERENCES businesses(id),
  checkout_id uuid REFERENCES checkouts(id),
  token_hash text NOT NULL UNIQUE,
  status text NOT NULL CHECK (status IN ('RESERVED','CONFIRMED','RELEASED','EXPIRED','REVERSED')),
  expires_at timestamptz NOT NULL,
  confirmed_by uuid REFERENCES users(id),
  confirmed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX reward_one_open_or_confirmed_redemption ON reward_redemptions(reward_grant_id) WHERE status IN ('RESERVED','CONFIRMED');

-- Community/retention: One historical purchase review per merchant order; refund does not delete
CREATE TABLE reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL UNIQUE,
  business_id uuid NOT NULL REFERENCES businesses(id),
  user_id uuid NOT NULL REFERENCES users(id),
  rating smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
  body text NOT NULL,
  status text NOT NULL DEFAULT 'PUBLISHED' CHECK (status IN ('PUBLISHED','HIDDEN','REMOVED_BY_AUTHOR')),
  edited_at timestamptz,
  moderation_reason text,
  FOREIGN KEY(order_id,business_id,user_id) REFERENCES orders(id,business_id,customer_user_id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Community/retention: Review edit history for moderation and author transparency
CREATE TABLE review_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  review_id uuid NOT NULL REFERENCES reviews(id),
  rating smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
  body text NOT NULL,
  edited_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Community/retention: Merchant reply without authority to erase customer review
CREATE TABLE review_replies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  review_id uuid NOT NULL UNIQUE REFERENCES reviews(id),
  business_id uuid NOT NULL REFERENCES businesses(id),
  author_user_id uuid NOT NULL REFERENCES users(id),
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Community/retention: Saved/followed businesses; never marketing permission
CREATE TABLE follows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  business_id uuid NOT NULL REFERENCES businesses(id),
  UNIQUE(user_id,business_id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Catalog/content: Merchant video/product promotion and expiring Live Liwa items
CREATE TABLE posts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  region_id uuid NOT NULL REFERENCES regions(id),
  business_id uuid NOT NULL REFERENCES businesses(id),
  branch_id uuid REFERENCES branches(id),
  media_id uuid REFERENCES media_assets(id),
  offer_id uuid REFERENCES offers(id),
  product_id uuid REFERENCES products(id),
  kind text NOT NULL CHECK (kind IN ('VIDEO','PRODUCT','LIVE_OFFER','ANNOUNCEMENT')),
  title_en text NOT NULL,
  title_ar text,
  body_en text NOT NULL DEFAULT '',
  body_ar text,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz,
  status text NOT NULL CHECK (status IN ('DRAFT','PUBLISHED','HIDDEN','EXPIRED')),
  CHECK (ends_at IS NULL OR ends_at > starts_at),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Community/retention: Return-to-Liwa public experience/event announcement
CREATE TABLE events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  region_id uuid NOT NULL REFERENCES regions(id),
  business_id uuid REFERENCES businesses(id),
  branch_id uuid REFERENCES branches(id),
  created_by uuid NOT NULL REFERENCES users(id),
  title_en text NOT NULL,
  title_ar text,
  details jsonb NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  status text NOT NULL CHECK (status IN ('DRAFT','PUBLISHED','CANCELLED','ENDED')),
  CHECK (ends_at > starts_at),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Community/retention: Purpose/channel-scoped positive consent with policy version
CREATE TABLE communication_consents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  business_id uuid REFERENCES businesses(id),
  region_id uuid REFERENCES regions(id),
  channel text NOT NULL CHECK (channel IN ('EMAIL','SMS','PUSH','IN_APP')),
  purpose text NOT NULL CHECK (purpose IN ('MERCHANT_MARKETING','REGION_MARKETING')),
  granted boolean NOT NULL DEFAULT false,
  policy_version text NOT NULL,
  source text NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((purpose='MERCHANT_MARKETING' AND business_id IS NOT NULL AND region_id IS NULL) OR (purpose='REGION_MARKETING' AND region_id IS NOT NULL AND business_id IS NULL)),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX consent_business_key ON communication_consents(user_id,business_id,channel,purpose) WHERE business_id IS NOT NULL;

CREATE UNIQUE INDEX consent_region_key ON communication_consents(user_id,region_id,channel,purpose) WHERE region_id IS NOT NULL;

-- Community/retention: Append-only grants/revocations with exact wording version
CREATE TABLE consent_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  consent_id uuid NOT NULL REFERENCES communication_consents(id),
  granted boolean NOT NULL,
  policy_version text NOT NULL,
  source text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Community/retention: Merchant or regional newsletter draft, approved send and recipient rules
CREATE TABLE notification_campaigns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid REFERENCES businesses(id),
  region_id uuid REFERENCES regions(id),
  created_by uuid NOT NULL REFERENCES users(id),
  channel text NOT NULL CHECK (channel IN ('EMAIL','SMS','PUSH','IN_APP')),
  subject text NOT NULL,
  content jsonb NOT NULL,
  audience_rules jsonb NOT NULL,
  status text NOT NULL CHECK (status IN ('DRAFT','SCHEDULED','SENDING','SENT','CANCELLED')),
  send_at timestamptz,
  CHECK (num_nonnulls(business_id,region_id) = 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Community/retention: In-app and outbound delivery records, suppressed at send time
CREATE TABLE notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  business_id uuid REFERENCES businesses(id),
  region_id uuid REFERENCES regions(id),
  campaign_id uuid REFERENCES notification_campaigns(id),
  kind text NOT NULL CHECK (kind IN ('TRANSACTIONAL','MARKETING')),
  channel text NOT NULL CHECK (channel IN ('EMAIL','SMS','PUSH','IN_APP')),
  template_key text NOT NULL,
  payload jsonb NOT NULL,
  deduplication_key text NOT NULL UNIQUE,
  status text NOT NULL CHECK (status IN ('QUEUED','SENT','FAILED','SUPPRESSED')),
  read_at timestamptz,
  provider_reference text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Community/retention: Bounce, complaint or opt-out prevents unwanted delivery
CREATE TABLE notification_suppressions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  channel text NOT NULL CHECK (channel IN ('EMAIL','SMS','PUSH','IN_APP')),
  reason text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  UNIQUE(user_id,channel),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Discovery: Optional saved itinerary with public stops, not continuous tracking
CREATE TABLE route_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  region_id uuid NOT NULL REFERENCES regions(id),
  preferences jsonb NOT NULL,
  stops jsonb NOT NULL,
  estimated_travel_seconds integer CHECK (estimated_travel_seconds >= 0),
  estimated_spend_minor bigint CHECK (estimated_spend_minor >= 0),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Campaigns: Contractual merchant payable simulation; payment allocation is separate
CREATE TABLE settlement_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES orders(id),
  business_id uuid NOT NULL REFERENCES businesses(id),
  amount_minor bigint NOT NULL CHECK (amount_minor >= 0),
  fee_minor bigint NOT NULL DEFAULT 0 CHECK (fee_minor >= 0),
  status text NOT NULL CHECK (status IN ('PENDING','ELIGIBLE','SIMULATED_PAID','HELD','REVERSED')),
  is_simulated boolean NOT NULL DEFAULT true CHECK (is_simulated),
  terms_snapshot jsonb NOT NULL,
  UNIQUE(order_id,business_id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Campaigns: Append-only refund/dispute adjustment against original allocation
CREATE TABLE settlement_adjustments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  settlement_allocation_id uuid NOT NULL REFERENCES settlement_allocations(id),
  refund_id uuid REFERENCES refunds(id),
  delta_minor bigint NOT NULL CHECK (delta_minor <> 0),
  reason text NOT NULL,
  source_key text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Wallet sandbox: Demo only: user, merchant and system accounts; not real stored funds
CREATE TABLE demo_wallet_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES users(id),
  business_id uuid REFERENCES businesses(id),
  kind text NOT NULL CHECK (kind IN ('USER','MERCHANT','DEMO_ISSUER')),
  currency char(3) NOT NULL DEFAULT 'AED' CHECK (currency='AED'),
  is_simulated boolean NOT NULL DEFAULT true CHECK (is_simulated),
  CHECK ((kind='USER' AND user_id IS NOT NULL AND business_id IS NULL) OR (kind='MERCHANT' AND business_id IS NOT NULL AND user_id IS NULL) OR (kind='DEMO_ISSUER' AND user_id IS NULL AND business_id IS NULL)),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX wallet_user_unique ON demo_wallet_accounts(user_id) WHERE user_id IS NOT NULL;

CREATE UNIQUE INDEX wallet_business_unique ON demo_wallet_accounts(business_id) WHERE business_id IS NOT NULL;

CREATE UNIQUE INDEX wallet_issuer_unique ON demo_wallet_accounts(kind) WHERE kind='DEMO_ISSUER';

-- Wallet sandbox: One double-sided transfer row, immutable, balanced by construction
CREATE TABLE demo_wallet_transfers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  debit_account_id uuid NOT NULL REFERENCES demo_wallet_accounts(id),
  credit_account_id uuid NOT NULL REFERENCES demo_wallet_accounts(id),
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  currency char(3) NOT NULL DEFAULT 'AED' CHECK (currency='AED'),
  payment_attempt_id uuid REFERENCES payment_attempts(id),
  refund_id uuid UNIQUE REFERENCES refunds(id),
  reversal_of uuid REFERENCES demo_wallet_transfers(id),
  source_key text NOT NULL UNIQUE,
  reason text NOT NULL,
  is_simulated boolean NOT NULL DEFAULT true CHECK (is_simulated),
  CHECK (debit_account_id <> credit_account_id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX wallet_forward_payment_once ON demo_wallet_transfers(payment_attempt_id) WHERE reversal_of IS NULL AND payment_attempt_id IS NOT NULL;

-- Operations: Immutable high-risk action log, with redacted before/after detail
CREATE TABLE audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id uuid REFERENCES users(id),
  business_id uuid REFERENCES businesses(id),
  region_id uuid REFERENCES regions(id),
  action text NOT NULL,
  resource_type text NOT NULL,
  resource_id uuid,
  request_id text NOT NULL,
  reason text,
  detail jsonb NOT NULL DEFAULT '{}',
  occurred_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Operations: Customer or merchant dispute, moderated access and resolution
CREATE TABLE support_cases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  region_id uuid NOT NULL REFERENCES regions(id),
  business_id uuid REFERENCES businesses(id),
  order_id uuid REFERENCES orders(id),
  opened_by uuid NOT NULL REFERENCES users(id),
  assigned_to uuid REFERENCES users(id),
  kind text NOT NULL,
  status text NOT NULL CHECK (status IN ('OPEN','IN_PROGRESS','WAITING','RESOLVED','CLOSED')),
  description text NOT NULL,
  resolution text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Operations: Reported content with neutral reason and appeal state
CREATE TABLE moderation_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reported_by uuid NOT NULL REFERENCES users(id),
  region_id uuid NOT NULL REFERENCES regions(id),
  resource_type text NOT NULL CHECK (resource_type IN ('BUSINESS','PRODUCT','POST','REVIEW','EVENT')),
  resource_id uuid NOT NULL,
  reason text NOT NULL,
  status text NOT NULL CHECK (status IN ('OPEN','REVIEWED','ACTIONED','DISMISSED','APPEALED')),
  reviewed_by uuid REFERENCES users(id),
  decision text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Operations: Authenticated account export/deletion tracking and protected-retention explanation
CREATE TABLE privacy_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  kind text NOT NULL CHECK (kind IN ('EXPORT','DELETE')),
  status text NOT NULL CHECK (status IN ('REQUESTED','VERIFYING','PROCESSING','COMPLETED','REJECTED')),
  reason text,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Operations: Scoped request identity and payload hash; response retained for safe replay
CREATE TABLE idempotency_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_scope text NOT NULL,
  operation text NOT NULL,
  key text NOT NULL,
  request_hash text NOT NULL,
  status text NOT NULL CHECK (status IN ('PROCESSING','COMPLETED','FAILED')),
  response_status integer,
  response_body jsonb,
  response_body_encrypted bytea,
  expires_at timestamptz NOT NULL,
  UNIQUE(actor_scope,operation,key),
  CHECK (num_nonnulls(response_body,response_body_encrypted) <= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Operations: Domain event committed with business state, retried at least once
CREATE TABLE outbox_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type text NOT NULL,
  aggregate_type text NOT NULL,
  aggregate_id uuid NOT NULL,
  aggregate_version integer NOT NULL CHECK (aggregate_version > 0),
  payload jsonb NOT NULL,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','PUBLISHED','DEAD_LETTER')),
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  available_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  last_error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Operations: Consumer-level deduplication for outbox replay safety
CREATE TABLE consumer_inbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  consumer_name text NOT NULL,
  event_id uuid NOT NULL REFERENCES outbox_events(id),
  processed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(consumer_name,event_id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Operations: Rebuildable aggregates, separated by source and assurance
CREATE TABLE analytics_daily (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  region_id uuid NOT NULL REFERENCES regions(id),
  business_id uuid REFERENCES businesses(id),
  local_date date NOT NULL,
  channel text NOT NULL,
  assurance text NOT NULL,
  metric text NOT NULL,
  value_numeric numeric NOT NULL,
  computed_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX analytics_business_key ON analytics_daily(business_id,local_date,channel,assurance,metric) WHERE business_id IS NOT NULL;

CREATE UNIQUE INDEX analytics_region_key ON analytics_daily(region_id,local_date,channel,assurance,metric) WHERE business_id IS NULL;

CREATE INDEX business_region_status ON businesses(region_id,status);

CREATE INDEX membership_user_active ON business_memberships(user_id,business_id,status);

CREATE INDEX product_business_status ON products(business_id,status);

CREATE INDEX checkout_business_status ON checkouts(business_id,status,created_at);

CREATE INDEX checkout_expiry ON checkouts(reservation_expires_at) WHERE status IN ('OPEN','PAYMENT_PENDING');

CREATE INDEX order_customer_time ON orders(customer_user_id,created_at DESC);

CREATE INDEX order_business_status ON orders(business_id,status,created_at DESC);

CREATE INDEX payment_checkout_status ON payment_attempts(checkout_id,status);

CREATE INDEX refund_payment_state ON refunds(payment_attempt_id,status);

CREATE INDEX stamp_passport_date ON stamps(passport_id,awarded_at DESC);

CREATE INDEX reward_user_status ON reward_grants(user_id,status,expires_at);

CREATE INDEX post_region_time ON posts(region_id,status,starts_at,ends_at);

CREATE INDEX event_region_time ON events(region_id,status,starts_at);

CREATE INDEX notification_user_date ON notifications(user_id,created_at DESC);

CREATE INDEX audit_business_date ON audit_events(business_id,occurred_at DESC);

CREATE INDEX outbox_dispatch ON outbox_events(status,available_at);

CREATE INDEX reservation_expiry ON inventory_reservations(status,expires_at);

CREATE INDEX provider_event_state ON provider_events(status,received_at);

CREATE INDEX reconciliation_status ON reconciliation_cases(status,created_at);

ALTER TABLE otp_challenges ADD CONSTRAINT otp_initiating_session_fk FOREIGN KEY (initiating_session_id) REFERENCES sessions(id);
ALTER TABLE businesses ADD CONSTRAINT business_logo_media_fk FOREIGN KEY (logo_media_id) REFERENCES media_assets(id);
ALTER TABLE businesses ADD CONSTRAINT business_cover_media_fk FOREIGN KEY (cover_media_id) REFERENCES media_assets(id);
-- Application role grants, encryption key management, immutable-table update
-- guards and optional RLS are deployment migrations, not silently enabled here.
-- updated_at is maintained by the application unit of work, not an implicit trigger.
-- Published versions, receipt rows, movements, transfers and audit/outbox events
-- are append-only by policy. Add database grants/triggers in the implementation.
COMMIT;
