-- Which member a name in an "Assigned to" list means, where an admin decided.
-- `user_id` NULL: the name is nobody here.
CREATE TABLE assignee_names (
  workspace_id text NOT NULL REFERENCES workspaces ON DELETE CASCADE,
  name_key     text NOT NULL,
  name         text NOT NULL,
  user_id      text,
  set_by       text NOT NULL,
  set_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, name_key)
);

-- Assignees in `cards`, `card_events` and `outbox` are member ids, or
-- `name:<text>` on boards that list people by name.
ALTER TABLE boards ADD COLUMN assignee_names text[] NOT NULL DEFAULT '{}';

ALTER TABLE cards
  ADD COLUMN priority    text,
  ADD COLUMN progress    real,
  -- The status the card had right before it was closed.
  ADD COLUMN closed_from text;

ALTER TABLE slack_settings
  ADD COLUMN channel_shows text NOT NULL DEFAULT 'high'
             CHECK (channel_shows IN ('high', 'all')),
  -- 1 is Monday, 7 is Sunday.
  ADD COLUMN days_off smallint[] NOT NULL DEFAULT '{}';

-- Read every board again, once and without messages: what is new here was on
-- the boards all along.
ALTER TABLE docs ADD COLUMN read_again boolean NOT NULL DEFAULT false;
UPDATE docs SET clock = 0, read_again = true WHERE is_board;
