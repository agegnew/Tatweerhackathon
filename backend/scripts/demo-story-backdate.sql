-- demo-story-backdate.sql: spread the demo story's walk-in "history" sales over the 6 days before today (UAE).
--
-- WHY: the API always records a sale at the current time, so after `pnpm demo:story` every sale is from today and
-- the merchant Insights charts show one bar. This moves ONLY the 16 walk-in terminal sales that demo-story.mjs
-- records with a marker (4 per demo shop), so the 7-day charts show a believable week.
--
-- WHAT IT TOUCHES (and nothing else). Rows are found by the marker the story stores as the terminal reference:
--   payment_attempts.manual_reference ~ '^DEMO-STORY-HIST-(PP|DC|OR|HW)-[1-9][0-9]*$'
--   AND method = 'EXTERNAL_CARD', the order has NO customer (walk-in), channel IN_STORE, status COMPLETED,
--   and the business is a demo business (businesses.is_demo).
-- For those orders, the same time shift is applied to the timestamps of:
--   orders (created_at, completed_at, updated_at), order_lines and order_payment_allocations (created_at, updated_at),
--   checkouts (created_at, opened_at, paid_at, reservation_expires_at, updated_at),
--   payment_attempts (created_at, captured_at, updated_at), fulfillments (created_at, delivered_at, updated_at).
-- Amounts, statuses, stock and every append-only ledger (order_status_events, inventory_movements, audit_events,
-- settlement tables) are NOT changed: their timeline entries keep the real recording time.
--
-- SAFE TO RE-RUN: the target time is computed from the marker and today's UAE date, so a second run on the same day
-- changes nothing (0 rows), and a run on a later day moves the sales into that day's last-7-days window again.
-- It refuses (and rolls back) if more than 16 rows match, so it can never sweep up other data.
--
-- HOW (the lead runs it; the API keeps running):
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/demo-story-backdate.sql
-- Run it after `pnpm demo:story` (and again after any later demo:story run that recorded new history sales).

\set ON_ERROR_STOP on
BEGIN;

CREATE TEMP TABLE story_history ON COMMIT DROP AS
WITH marked AS (
  SELECT o.id AS order_id, o.checkout_id, pa.id AS attempt_id, o.completed_at,
         (regexp_match(pa.manual_reference, '^DEMO-STORY-HIST-(PP|DC|OR|HW)-([1-9][0-9]*)$')) AS m
    FROM payment_attempts pa
    JOIN orders o ON o.checkout_id = pa.checkout_id
    JOIN businesses b ON b.id = o.business_id
   WHERE pa.method = 'EXTERNAL_CARD'
     AND pa.manual_reference ~ '^DEMO-STORY-HIST-(PP|DC|OR|HW)-[1-9][0-9]*$'
     AND o.customer_user_id IS NULL
     AND o.channel = 'IN_STORE'
     AND o.status = 'COMPLETED'
     AND o.completed_at IS NOT NULL
     AND b.is_demo
), placed AS (
  SELECT order_id, checkout_id, attempt_id, completed_at, m[1] AS shop, m[2]::int AS n,
         CASE m[1] WHEN 'PP' THEN 0 WHEN 'DC' THEN 1 WHEN 'OR' THEN 2 ELSE 3 END AS k
    FROM marked
)
SELECT order_id, checkout_id, attempt_id, shop, n,
       -- 1..6 days ago (with today's real sales, every day of a 7-day chart has sales), 10:00-18:59 UAE time.
       (((now() AT TIME ZONE 'Asia/Dubai')::date - (((n * 2 + k) % 6) + 1))
          + make_interval(hours => 10 + ((n * 3 + k) % 9), mins => (n * 17 + k * 11) % 60))
         AT TIME ZONE 'Asia/Dubai' AS target_at,
       completed_at
  FROM placed;

DO $$
DECLARE c integer;
BEGIN
  SELECT count(*) INTO c FROM story_history;
  IF c > 16 THEN
    RAISE EXCEPTION 'demo-story-backdate: % marked walk-in sales found (expected at most 16); nothing changed', c;
  END IF;
  RAISE NOTICE 'demo-story-backdate: % marked walk-in sales found', c;
END $$;

CREATE TEMP TABLE story_shift ON COMMIT DROP AS
SELECT order_id, checkout_id, attempt_id, shop, n, target_at, target_at - completed_at AS delta
  FROM story_history
 WHERE target_at <> completed_at;

UPDATE orders o SET created_at = o.created_at + s.delta, completed_at = s.target_at, updated_at = o.updated_at + s.delta
  FROM story_shift s WHERE o.id = s.order_id;

UPDATE order_lines l SET created_at = l.created_at + s.delta, updated_at = l.updated_at + s.delta
  FROM story_shift s WHERE l.order_id = s.order_id;

UPDATE order_payment_allocations a SET created_at = a.created_at + s.delta, updated_at = a.updated_at + s.delta
  FROM story_shift s WHERE a.order_id = s.order_id;

UPDATE checkouts c SET created_at = c.created_at + s.delta,
                       opened_at = c.opened_at + s.delta,
                       paid_at = c.paid_at + s.delta,
                       reservation_expires_at = c.reservation_expires_at + s.delta,
                       updated_at = c.updated_at + s.delta
  FROM story_shift s WHERE c.id = s.checkout_id;

UPDATE payment_attempts p SET created_at = p.created_at + s.delta,
                              captured_at = p.captured_at + s.delta,
                              updated_at = p.updated_at + s.delta
  FROM story_shift s WHERE p.id = s.attempt_id;

UPDATE fulfillments f SET created_at = f.created_at + s.delta,
                          delivered_at = f.delivered_at + s.delta,
                          updated_at = f.updated_at + s.delta
  FROM story_shift s WHERE f.order_id = s.order_id;

-- What moved (no personal data: walk-in sales have no customer).
SELECT shop, n, to_char(target_at AT TIME ZONE 'Asia/Dubai', 'YYYY-MM-DD HH24:MI') AS completed_uae
  FROM story_shift ORDER BY target_at;

COMMIT;
