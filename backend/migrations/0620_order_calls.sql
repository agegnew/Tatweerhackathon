-- 0620: "New order" phone calls for merchants. An owner opts in with a phone number; each new online order rings it
-- with an Arabic Fish Audio message, and pressing 1 moves the order to PREPARING. One call per order (UNIQUE
-- order_id). Clips are generated before the call is placed and served by token (single call, 30 min lifetime).
CREATE TABLE business_call_settings (
  business_id uuid PRIMARY KEY REFERENCES businesses(id),
  phone_encrypted bytea NOT NULL,
  phone_last4 text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  enabled_by_user_id uuid NOT NULL REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE order_calls (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('ORDER','TEST')),
  order_id uuid UNIQUE REFERENCES orders(id),
  business_id uuid NOT NULL REFERENCES businesses(id),
  status text NOT NULL DEFAULT 'QUEUED' CHECK (status IN ('QUEUED','DIALING','CALLED','PRESSED','FAILED')),
  attempts integer NOT NULL DEFAULT 0,
  token_hash text UNIQUE,
  clip_main bytea,
  clip_done bytea,
  twilio_sid text,
  error text,
  expires_at timestamptz NOT NULL,
  pressed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'ORDER') = (order_id IS NOT NULL))
);
CREATE INDEX order_calls_queued ON order_calls(created_at) WHERE status = 'QUEUED';
