-- 0200 (BE-010/BE-011/BE-012/BE-013/BE-015, sale-loop range 0200-0219).
-- The reference schema has no table for short-lived realtime connection tickets and lacks the lookup and
-- uniqueness indexes the checkout -> payment -> order -> receipt loop relies on.

-- Realtime: single-use, hashed, short-lived connection tickets scoped to one readable resource
-- (12-API-SPECIFICATION §8, 09-SYSTEM-ARCHITECTURE §6). Only the keyed hash of the ticket is stored.
CREATE TABLE realtime_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash text NOT NULL UNIQUE,
  resource_type text NOT NULL CHECK (resource_type IN ('CHECKOUT','ORDER','PASSPORT')),
  resource_id uuid NOT NULL,
  user_id uuid REFERENCES users(id),
  guest_session_id uuid REFERENCES sessions(id),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  CHECK (num_nonnulls(user_id, guest_session_id) = 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX realtime_ticket_expiry ON realtime_tickets(expires_at);

-- Checkout links: at most one live (unrevoked) QR link per checkout; refresh revokes before issuing.
CREATE INDEX checkout_link_checkout ON checkout_links(checkout_id, created_at DESC);
CREATE UNIQUE INDEX checkout_link_one_live ON checkout_links(checkout_id) WHERE revoked_at IS NULL;

-- Receipt claims: one outstanding (unrevoked, unconsumed) claim proof per checkout; reissue revokes first.
CREATE INDEX receipt_claim_checkout ON receipt_claims(checkout_id);
CREATE UNIQUE INDEX receipt_claim_one_outstanding ON receipt_claims(checkout_id) WHERE revoked_at IS NULL AND claimed_at IS NULL;

-- One fulfillment record per merchant order (handover/pickup/delivery evidence).
CREATE UNIQUE INDEX fulfillment_one_per_order ON fulfillments(order_id) WHERE order_id IS NOT NULL;
CREATE INDEX order_status_event_order ON order_status_events(order_id, created_at);
CREATE INDEX order_guest_session ON orders(guest_session_id) WHERE guest_session_id IS NOT NULL;
CREATE INDEX order_business_branch_time ON orders(business_id, branch_id, created_at DESC);

-- Reconciliation: one case per payment attempt and kind, so timeouts/late events/rechecks never duplicate it.
CREATE UNIQUE INDEX reconciliation_attempt_kind ON reconciliation_cases(payment_attempt_id, kind) WHERE payment_attempt_id IS NOT NULL;
CREATE INDEX reconciliation_checkout ON reconciliation_cases(checkout_id);

-- Payment attempts by provider reference (webhook lookup) are covered by UNIQUE(provider, provider_reference).
CREATE INDEX checkout_pending_since ON checkouts(opened_at) WHERE status = 'PAYMENT_PENDING';
CREATE INDEX checkout_payer_user ON checkouts(payer_user_id) WHERE payer_user_id IS NOT NULL;

-- Order loyalty status asks whether the passport consumer already evaluated an order's completion/claim
-- events (consumer_inbox joined to outbox_events by aggregate). Index the aggregate lookup.
CREATE INDEX outbox_aggregate ON outbox_events(aggregate_type, aggregate_id);

-- Order status events are append-only fulfillment evidence (11-DATABASE-DESIGN §3).
CREATE FUNCTION order_status_events_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'order_status_events is append-only (% rejected)', TG_OP USING ERRCODE = 'restrict_violation';
END;
$$;
CREATE TRIGGER order_status_events_no_update_delete
  BEFORE UPDATE OR DELETE ON order_status_events
  FOR EACH ROW EXECUTE FUNCTION order_status_events_append_only();
