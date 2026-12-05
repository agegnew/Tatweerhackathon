-- 0140 (BE-009, BE-023): short-lived route previews, saved-plan metadata and discovery indexes.
--
-- route_previews holds the itinerary a visitor (user or guest session) just previewed so that
-- saveRoute(previewId) can persist exactly what was shown. It never stores the start coordinates,
-- an IP address or any movement history: only preferences and public stops. Rows expire (default
-- 30 minutes) and are deleted by the routes.purge-expired job.
CREATE TABLE route_previews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_scope text NOT NULL CHECK (actor_scope ~ '^(user|guest):[0-9a-f-]{36}$'),
  region_id uuid NOT NULL REFERENCES regions(id),
  preferences jsonb NOT NULL,
  stops jsonb NOT NULL,
  estimated_travel_seconds integer CHECK (estimated_travel_seconds >= 0),
  estimated_spend_minor bigint NOT NULL CHECK (estimated_spend_minor >= 0),
  travel_estimate_status text NOT NULL CHECK (travel_estimate_status IN ('AVAILABLE','UNAVAILABLE')),
  warnings jsonb NOT NULL DEFAULT '[]',
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX route_previews_expiry ON route_previews(expires_at);

-- Saved plans keep the honesty labels shown at preview time and the preview they came from
-- (one saved plan per user and preview).
ALTER TABLE route_plans
  ADD COLUMN travel_estimate_status text NOT NULL DEFAULT 'AVAILABLE'
    CHECK (travel_estimate_status IN ('AVAILABLE','UNAVAILABLE')),
  ADD COLUMN warnings jsonb NOT NULL DEFAULT '[]',
  ADD COLUMN source_preview_id uuid;
CREATE UNIQUE INDEX route_plans_user_preview ON route_plans(user_id, source_preview_id) WHERE source_preview_id IS NOT NULL;
CREATE INDEX route_plans_user_time ON route_plans(user_id, created_at DESC, id DESC);
CREATE INDEX route_plans_expiry ON route_plans(expires_at);

-- Discovery read paths: region/status filtering of branches, business lookups and name-ordered lists.
CREATE INDEX discovery_branch_region_status ON branches(region_id, status);
CREATE INDEX discovery_branch_business ON branches(business_id);
CREATE INDEX discovery_business_status_name ON businesses(status, name_en, id);
CREATE INDEX discovery_variant_product_active ON product_variants(product_id) WHERE active;
