-- Who made a card. Filled once, from the card itself, and never changed after.
ALTER TABLE cards
  ADD COLUMN created_by text,
  -- Accepted values of the protected columns: { [columnId]: { type, value } }.
  -- A column without an entry has no accepted value yet: the next one counts.
  ADD COLUMN protected_values jsonb NOT NULL DEFAULT '{}';

-- [{ id, name, type, options, role? }]; role: status, assignees or due.
ALTER TABLE boards ADD COLUMN columns jsonb NOT NULL DEFAULT '[]';

ALTER TABLE card_events
  -- Empty: unknown. Several: one of them.
  ADD COLUMN actor_ids text[] NOT NULL DEFAULT '{}',
  -- What was different, for display. NULL in rows from before this migration.
  ADD COLUMN changes jsonb;

ALTER TABLE workspaces
  ADD COLUMN protect_due     boolean NOT NULL DEFAULT true,
  ADD COLUMN protected_names text[] NOT NULL DEFAULT '{}';

CREATE TABLE card_comments (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL REFERENCES workspaces ON DELETE CASCADE,
  doc_id       text NOT NULL,
  card_id      text NOT NULL,
  author_id    text NOT NULL,
  body         text NOT NULL,
  mentions     text[] NOT NULL DEFAULT '{}',
  created_at   timestamptz NOT NULL DEFAULT now(),
  edited_at    timestamptz,
  deleted_at   timestamptz,
  deleted_by   text
);
CREATE INDEX card_comments_card ON card_comments (workspace_id, doc_id, card_id, created_at);

-- Texts that were replaced. Not shown anywhere.
CREATE TABLE card_comment_versions (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  comment_id  uuid NOT NULL REFERENCES card_comments ON DELETE CASCADE,
  body        text NOT NULL,
  mentions    text[] NOT NULL,
  replaced_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE change_requests (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL REFERENCES workspaces ON DELETE CASCADE,
  doc_id       text NOT NULL,
  card_id      text NOT NULL,
  board_id     text NOT NULL,
  column_id    text NOT NULL,
  field        text NOT NULL,
  from_value   jsonb NOT NULL,
  to_value     jsonb NOT NULL,
  -- Ready to show, as it was when the request was filed.
  from_text    text,
  to_text      text,
  requested_by text NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  reason       text,
  -- The new value is on the board already and could not be taken back.
  in_place     boolean NOT NULL DEFAULT false,
  state        text NOT NULL DEFAULT 'pending'
               CHECK (state IN ('pending', 'approved', 'rejected', 'cancelled')),
  decided_by   text,
  decided_at   timestamptz,
  decision_reason text,
  CHECK ((state = 'pending') = (decided_at IS NULL))
);
CREATE INDEX change_requests_card ON change_requests (workspace_id, doc_id, card_id);
CREATE UNIQUE INDEX change_requests_one_pending
  ON change_requests (workspace_id, doc_id, card_id, column_id, requested_by)
  WHERE state = 'pending';

-- Comments and requests go through the same queue as changes. `kind` is then
-- comment, request or decision, and `note` has the content.
ALTER TABLE outbox ADD COLUMN note jsonb;

-- Read every board again, once and without messages.
UPDATE docs SET clock = 0, read_again = true WHERE is_board;
