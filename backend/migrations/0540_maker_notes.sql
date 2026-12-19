-- 0540 Meet the maker: one short message per shop, read by the public page behind the sticker on a product.
CREATE TABLE maker_notes (
  business_id uuid PRIMARY KEY REFERENCES businesses(id),
  speaker_en text NOT NULL CHECK (char_length(speaker_en) BETWEEN 1 AND 80),
  speaker_ar text CHECK (char_length(speaker_ar) BETWEEN 1 AND 80),
  message_en text NOT NULL CHECK (char_length(message_en) BETWEEN 1 AND 280),
  message_ar text CHECK (char_length(message_ar) BETWEEN 1 AND 280),
  -- A recording is a file of the visitor app, added by the team; never an address someone typed.
  voice_path text CHECK (voice_path ~ '^/voice/makers/[0-9a-f-]{36}\.mp3$'),
  voice_seconds integer CHECK (voice_seconds BETWEEN 1 AND 60),
  -- A sample recording is labelled as one on the page. A real family's voice needs the date they agreed to it.
  voice_sample boolean NOT NULL DEFAULT true,
  voice_consent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((voice_path IS NULL) = (voice_seconds IS NULL)),
  CHECK (voice_path IS NULL OR voice_sample OR voice_consent_at IS NOT NULL)
);
