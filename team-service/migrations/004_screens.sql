-- Pictures of the product's screens, sent by a nightly job. They belong to the
-- whole service, not to one workspace.
CREATE TABLE screen_images (
  hash       text PRIMARY KEY CHECK (hash ~ '^[0-9a-f]{64}$'),
  data       bytea NOT NULL,
  width      integer NOT NULL,
  height     integer NOT NULL,
  -- Somebody picked it for a card: never deleted.
  kept       boolean NOT NULL DEFAULT false,
  -- When it was last part of a set.
  current_at timestamptz NOT NULL DEFAULT now()
);
-- PNG files are compressed already.
ALTER TABLE screen_images ALTER COLUMN data SET STORAGE EXTERNAL;

CREATE TABLE screens (
  product      text NOT NULL,
  key          text NOT NULL,
  area         text NOT NULL,
  title        text NOT NULL,
  -- Chosen by a service admin. Wins over `title`, which the job sends.
  custom_title text,
  image        text NOT NULL REFERENCES screen_images,
  changed_at   timestamptz NOT NULL DEFAULT now(),
  -- No longer part of the product.
  removed_at   timestamptz,
  PRIMARY KEY (product, key)
);
CREATE INDEX screens_image ON screens (image);

CREATE TABLE screen_sets (
  product      text PRIMARY KEY,
  commit_id    text,
  taken_at     timestamptz NOT NULL,
  published_at timestamptz NOT NULL DEFAULT now()
);
