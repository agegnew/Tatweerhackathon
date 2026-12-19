-- 0660: After Liwa. A festival visit becomes a booking for the season the farm or maker already works to:
--   BISHARA        the first rutab of the season, booked in December, sent to named people on "Bishara day"
--   TANBEET        a pollination kit (fresh spathes) for a palm at home, with a care calendar to harvest
--   CHAMPION       stored dates of a farm that won an official date competition, reserved for Ramadan or July
--   MADE_TO_ORDER  Talli or Sadu made for an occasion (Eid, a wedding), accepted by the maker, photo halfway
-- Every booking pays a deposit now and the rest on delivery. Deposits are simulated AirPay payments, like every
-- payment in the demo; they never enter the sale, refund or settlement ledgers.
--
-- farm_awards are official competition results entered by the region's community admin. A farm can never create
-- or edit its own award; an award covers one farm, one category (variety) and one season, and it expires.

CREATE TABLE farm_awards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  region_id uuid NOT NULL REFERENCES regions(id),
  business_id uuid NOT NULL REFERENCES businesses(id),
  competition_en text NOT NULL CHECK (char_length(competition_en) BETWEEN 2 AND 80),
  competition_ar text CHECK (competition_ar IS NULL OR char_length(competition_ar) BETWEEN 2 AND 80),
  category_en text NOT NULL CHECK (char_length(category_en) BETWEEN 2 AND 40),
  category_ar text CHECK (category_ar IS NULL OR char_length(category_ar) BETWEEN 2 AND 40),
  place integer NOT NULL CHECK (place BETWEEN 1 AND 50),
  season_year integer NOT NULL CHECK (season_year BETWEEN 2000 AND 2100),
  source_url text CHECK (source_url IS NULL OR source_url ~ '^https://'),
  valid_until date NOT NULL,
  created_by_user_id uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  revoked_by_user_id uuid REFERENCES users(id)
);
CREATE UNIQUE INDEX farm_awards_one_result ON farm_awards(business_id, lower(competition_en), lower(category_en), season_year)
  WHERE revoked_at IS NULL;
CREATE INDEX farm_awards_region ON farm_awards(region_id, season_year DESC, place) WHERE revoked_at IS NULL;
CREATE INDEX farm_awards_business ON farm_awards(business_id) WHERE revoked_at IS NULL;

CREATE TABLE season_offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id),
  kind text NOT NULL CHECK (kind IN ('BISHARA','TANBEET','CHAMPION','MADE_TO_ORDER')),
  title_en text NOT NULL CHECK (char_length(title_en) BETWEEN 2 AND 60),
  title_ar text CHECK (title_ar IS NULL OR char_length(title_ar) BETWEEN 2 AND 60),
  unit_en text NOT NULL CHECK (char_length(unit_en) BETWEEN 1 AND 40),
  unit_ar text CHECK (unit_ar IS NULL OR char_length(unit_ar) BETWEEN 1 AND 40),
  variety text CHECK (variety IS NULL OR char_length(variety) BETWEEN 2 AND 40),
  price_minor integer NOT NULL CHECK (price_minor BETWEEN 100 AND 10000000),
  deposit_minor integer NOT NULL CHECK (deposit_minor >= 100 AND deposit_minor <= price_minor),
  capacity integer NOT NULL CHECK (capacity BETWEEN 1 AND 5000),
  booked integer NOT NULL DEFAULT 0 CHECK (booked >= 0 AND booked <= capacity),
  max_per_booking integer NOT NULL DEFAULT 6 CHECK (max_per_booking BETWEEN 1 AND 20),
  window_start date NOT NULL,
  window_end date NOT NULL,
  occasions text[] NOT NULL DEFAULT '{}',
  award_id uuid REFERENCES farm_awards(id),
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','PAUSED','READY','CLOSED')),
  picked_on date,
  ready_at timestamptz,
  created_by_user_id uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (window_end >= window_start),
  CHECK (window_end <= window_start + 370),
  CHECK ((kind = 'CHAMPION') = (award_id IS NOT NULL)),
  CHECK ((kind = 'MADE_TO_ORDER') = (cardinality(occasions) > 0))
);
CREATE INDEX season_offers_business ON season_offers(business_id, created_at DESC);
CREATE INDEX season_offers_public ON season_offers(window_start) WHERE status IN ('OPEN','READY');

CREATE TABLE season_bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  offer_id uuid NOT NULL REFERENCES season_offers(id),
  business_id uuid NOT NULL REFERENCES businesses(id),
  user_id uuid NOT NULL REFERENCES users(id),
  reference text NOT NULL UNIQUE,
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 20),
  unit_price_minor integer NOT NULL,
  total_minor integer NOT NULL,
  deposit_minor integer NOT NULL CHECK (deposit_minor <= total_minor),
  payment_method text NOT NULL CHECK (payment_method IN ('PROVIDER_CARD','APPLE_PAY','GOOGLE_PAY','DEMO_WALLET')),
  status text NOT NULL DEFAULT 'BOOKED' CHECK (status IN ('BOOKED','ACCEPTED','READY','DELIVERED','CANCELLED','DECLINED')),
  -- Gift recipients (BISHARA): [{ name, city, phoneCiphertext, phoneLast4 }]. The phone is field-encrypted.
  recipients jsonb NOT NULL DEFAULT '[]',
  gift_message text CHECK (gift_message IS NULL OR char_length(gift_message) <= 140),
  occasion text CHECK (occasion IS NULL OR occasion IN ('EID_AL_FITR','EID_AL_ADHA','WEDDING','NATIONAL_DAY','OTHER')),
  due_date date,
  buyer_note text CHECK (buyer_note IS NULL OR char_length(buyer_note) <= 280),
  maker_note text CHECK (maker_note IS NULL OR char_length(maker_note) <= 280),
  made_by text CHECK (made_by IS NULL OR char_length(made_by) <= 80),
  progress_photo_url text,
  progress_note text CHECK (progress_note IS NULL OR char_length(progress_note) <= 280),
  progress_at timestamptz,
  care_done text[] NOT NULL DEFAULT '{}',
  deposit_paid_at timestamptz NOT NULL DEFAULT now(),
  accepted_at timestamptz,
  ready_at timestamptz,
  delivered_at timestamptz,
  closed_at timestamptz,
  refunded_minor integer NOT NULL DEFAULT 0 CHECK (refunded_minor >= 0 AND refunded_minor <= deposit_minor),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX season_bookings_user ON season_bookings(user_id, created_at DESC);
CREATE INDEX season_bookings_offer ON season_bookings(offer_id, created_at);
CREATE INDEX season_bookings_business ON season_bookings(business_id, created_at DESC);
