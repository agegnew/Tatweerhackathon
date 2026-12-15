-- 0640: orders are looked up by their checkout everywhere (the sale screen, payments, refunds, the activity log's
-- order reference) and had no index on checkout_id, so each lookup read the whole table.
CREATE INDEX IF NOT EXISTS orders_checkout ON orders(checkout_id);
