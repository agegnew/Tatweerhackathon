-- 0440 (BE-033 AirPay demo wallet; also BE-004/BE-035 platform region grant provenance).

-- Demo wallet ledger (11-DATABASE-DESIGN §9). One double-sided row per transfer, balanced by construction; balances
-- are sums of credits minus debits. Transfers are immutable: a refund is a new reversal row, never an edit. This is an
-- application control (a database superuser can still bypass it); TRUNCATE (guarded demo reset only) is not a row
-- operation.
CREATE FUNCTION demo_wallet_transfers_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'demo_wallet_transfers is append-only (% rejected)', TG_OP USING ERRCODE = 'restrict_violation';
END;
$$;
CREATE TRIGGER demo_wallet_transfers_no_update_delete
  BEFORE UPDATE OR DELETE ON demo_wallet_transfers
  FOR EACH ROW EXECUTE FUNCTION demo_wallet_transfers_immutable();

-- A refund transfer always reverses the forward payment transfer it returns money from.
ALTER TABLE demo_wallet_transfers ADD CONSTRAINT demo_wallet_refund_is_reversal CHECK (refund_id IS NULL OR reversal_of IS NOT NULL);

-- Balance sums and history per account; reversal totals per forward transfer.
CREATE INDEX demo_wallet_transfers_debit ON demo_wallet_transfers(debit_account_id, created_at DESC, id DESC);
CREATE INDEX demo_wallet_transfers_credit ON demo_wallet_transfers(credit_account_id, created_at DESC, id DESC);
CREATE INDEX demo_wallet_transfers_reversal ON demo_wallet_transfers(reversal_of) WHERE reversal_of IS NOT NULL;

-- Regional grants (assignRegionalGrant / revokeRegionalGrant): who granted, why, and who revoked. Rows created before
-- this migration (seeds, fixtures) keep NULL provenance.
ALTER TABLE region_memberships
  ADD COLUMN reason text,
  ADD COLUMN granted_by uuid REFERENCES users(id),
  ADD COLUMN revoked_at timestamptz,
  ADD COLUMN revoked_by uuid REFERENCES users(id),
  ADD COLUMN revoke_reason text;
CREATE INDEX region_memberships_region_active ON region_memberships(region_id, created_at, id) WHERE status = 'ACTIVE';
