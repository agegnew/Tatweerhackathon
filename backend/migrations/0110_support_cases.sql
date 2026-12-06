-- 0110 (BE-035 support cases): optimistic-locking version (ETag/If-Match), subject and resolution consistency,
-- and the indexes the regional queue and per-user rate review need. The reference table stays the source of
-- truth for every other column; nothing here touches orders, payments or refunds.

ALTER TABLE support_cases ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK (version > 0);

-- Every case has a server-derived subject (an order or a business); the region is derived from it.
ALTER TABLE support_cases ADD CONSTRAINT support_cases_subject_required
  CHECK (business_id IS NOT NULL OR order_id IS NOT NULL);
-- An order-scoped case always records the order's own business (orders has UNIQUE(id, business_id)).
ALTER TABLE support_cases ADD CONSTRAINT support_cases_order_business_fk
  FOREIGN KEY (order_id, business_id) REFERENCES orders(id, business_id);
-- A resolved or closed case carries its resolution reason.
ALTER TABLE support_cases ADD CONSTRAINT support_cases_resolution_required
  CHECK (status NOT IN ('RESOLVED','CLOSED') OR (resolution IS NOT NULL AND length(btrim(resolution)) >= 3));

-- Regional triage queue: active cases, oldest first, keyset (created_at, id).
CREATE INDEX support_cases_region_queue ON support_cases(region_id, created_at, id) WHERE status <> 'CLOSED';
CREATE INDEX support_cases_opened_by ON support_cases(opened_by, created_at DESC);
