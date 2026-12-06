-- 0240 (BE-024 Live Liwa posts, BE-028 Return to Liwa events): additive columns the reference schema lacks.

-- Posts: optimistic concurrency (ETag/If-Match), the author, the FIRST publication instant (feed order;
-- unpublish/republish never re-bumps a post to the top) and moderation visibility kept separate from the
-- merchant lifecycle: a moderation RESTORE never republishes a post the merchant unpublished, and an
-- unpublish/republish cycle cannot clear a moderation HIDE. moderated_at orders HIDE/RESTORE decisions so a
-- delayed or redelivered older decision cannot override a newer one.
ALTER TABLE posts
  ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  ADD COLUMN created_by uuid REFERENCES users(id),
  ADD COLUMN published_at timestamptz,
  ADD COLUMN moderation_hidden boolean NOT NULL DEFAULT false,
  ADD COLUMN moderation_reason text,
  ADD COLUMN moderated_at timestamptz;
-- A post's branch must belong to the post's business (branches has UNIQUE(id, business_id)).
ALTER TABLE posts ADD CONSTRAINT posts_branch_same_business
  FOREIGN KEY (branch_id, business_id) REFERENCES branches(id, business_id);
CREATE INDEX post_feed ON posts(region_id, published_at DESC, id DESC) WHERE status = 'PUBLISHED' AND NOT moderation_hidden;
CREATE INDEX post_business_time ON posts(business_id, created_at DESC, id DESC);
CREATE INDEX post_publication_expiry ON posts(ends_at) WHERE status = 'PUBLISHED';

-- Events: who organizes the listing (a business, or the regional community team), optimistic concurrency,
-- first publication/cancellation instants (a cancelled event that was public stays readable and labeled;
-- a cancelled draft never becomes public) and moderation visibility with the same ordering guard as posts.
ALTER TABLE events
  ADD COLUMN organizer text NOT NULL DEFAULT 'BUSINESS' CHECK (organizer IN ('BUSINESS','REGION')),
  ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  ADD COLUMN published_at timestamptz,
  ADD COLUMN cancelled_at timestamptz,
  ADD COLUMN moderation_hidden boolean NOT NULL DEFAULT false,
  ADD COLUMN moderation_reason text,
  ADD COLUMN moderated_at timestamptz;
ALTER TABLE events ADD CONSTRAINT events_business_organizer CHECK (organizer <> 'BUSINESS' OR business_id IS NOT NULL);
ALTER TABLE events ADD CONSTRAINT events_branch_needs_business CHECK (branch_id IS NULL OR business_id IS NOT NULL);
ALTER TABLE events ADD CONSTRAINT events_branch_same_business
  FOREIGN KEY (branch_id, business_id) REFERENCES branches(id, business_id);
ALTER TABLE events ADD CONSTRAINT events_cancelled_state CHECK ((status = 'CANCELLED') = (cancelled_at IS NOT NULL));
CREATE INDEX event_public_upcoming ON events(region_id, starts_at, id) WHERE status = 'PUBLISHED' AND NOT moderation_hidden;
CREATE INDEX event_business_managed ON events(business_id, created_at DESC, id DESC) WHERE organizer = 'BUSINESS';
CREATE INDEX event_region_managed ON events(region_id, created_at DESC, id DESC) WHERE organizer = 'REGION';
CREATE INDEX event_publication_end ON events(ends_at) WHERE status = 'PUBLISHED';
