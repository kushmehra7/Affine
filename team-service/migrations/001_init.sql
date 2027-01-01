CREATE TABLE workspaces (
  workspace_id   text PRIMARY KEY,
  timezone       text NOT NULL DEFAULT 'Asia/Kolkata',
  done_statuses  text[] NOT NULL DEFAULT ARRAY['Done', 'Completed', 'Closed'],
  tracked_since  timestamptz,
  last_synced_at timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now()
);

-- The bot's AFFiNE session, so that a restart does not need a new sign-in.
CREATE TABLE bot_session (
  only_one         boolean PRIMARY KEY DEFAULT true CHECK (only_one),
  cookie_encrypted text NOT NULL,
  saved_at         timestamptz NOT NULL DEFAULT now()
);

-- Access control ------------------------------------------------------------

CREATE TABLE service_admins (
  workspace_id text NOT NULL REFERENCES workspaces ON DELETE CASCADE,
  user_id      text NOT NULL,
  added_by     text NOT NULL,
  added_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, user_id)
);

CREATE TABLE tasks_only_people (
  workspace_id text NOT NULL REFERENCES workspaces ON DELETE CASCADE,
  user_id      text NOT NULL,
  added_by     text NOT NULL,
  added_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, user_id)
);
COMMENT ON TABLE tasks_only_people IS
  'Limits what the app shows. AFFiNE itself still accepts other edits.';

CREATE TABLE access_policies (
  workspace_id     text NOT NULL REFERENCES workspaces ON DELETE CASCADE,
  action           text NOT NULL,
  allowed_roles    text[] NOT NULL,
  allowed_user_ids text[] NOT NULL,
  denied_user_ids  text[] NOT NULL,
  updated_by       text NOT NULL,
  updated_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, action)
);

-- What "make view-only" changed in AFFiNE, so that it can be undone.
CREATE TABLE view_only_grants (
  workspace_id  text NOT NULL REFERENCES workspaces ON DELETE CASCADE,
  user_id       text NOT NULL,
  doc_id        text NOT NULL,
  previous_role text,
  set_by        text NOT NULL,
  set_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, user_id, doc_id)
);

CREATE TABLE audit_log (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at           timestamptz NOT NULL DEFAULT now(),
  workspace_id text NOT NULL,
  actor_id     text NOT NULL,
  action       text NOT NULL,
  detail       jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX audit_log_workspace ON audit_log (workspace_id, at);

-- Boards --------------------------------------------------------------------

CREATE TABLE docs (
  workspace_id text NOT NULL REFERENCES workspaces ON DELETE CASCADE,
  doc_id       text NOT NULL,
  -- Differs from doc_id only in workspaces from old AFFiNE versions.
  storage_id   text NOT NULL,
  title        text NOT NULL DEFAULT '',
  -- hidden: the bot can no longer read it. Its cards are left out everywhere.
  state        text NOT NULL DEFAULT 'active'
               CHECK (state IN ('active', 'trashed', 'deleted', 'hidden')),
  hidden_at    timestamptz,
  is_board     boolean NOT NULL DEFAULT false,
  open_to_all  boolean NOT NULL DEFAULT false,
  reader_ids   text[] NOT NULL DEFAULT '{}',
  clock        bigint NOT NULL DEFAULT 0,
  seen_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, doc_id)
);

CREATE TABLE boards (
  workspace_id text NOT NULL,
  doc_id       text NOT NULL,
  board_id     text NOT NULL,
  title        text NOT NULL,
  statuses     text[] NOT NULL,
  PRIMARY KEY (workspace_id, doc_id, board_id),
  FOREIGN KEY (workspace_id, doc_id) REFERENCES docs ON DELETE CASCADE
);

-- Current state of every card, also of deleted ones.
CREATE TABLE cards (
  workspace_id        text NOT NULL,
  doc_id              text NOT NULL,
  card_id             text NOT NULL,
  board_id            text NOT NULL,
  title               text NOT NULL,
  status              text,
  assignee_ids        text[] NOT NULL,
  due                 timestamptz,
  fields              jsonb NOT NULL DEFAULT '{}',
  done                boolean NOT NULL,
  created_at          timestamptz,
  first_seen_at       timestamptz NOT NULL,
  last_seen_at        timestamptz NOT NULL,
  -- Set while the card is closed after it was seen open. Cleared on reopen.
  closed_at           timestamptz,
  closed_assignee_ids text[],
  closed_due          timestamptz,
  deleted_at          timestamptz,
  PRIMARY KEY (workspace_id, doc_id, card_id),
  FOREIGN KEY (workspace_id, doc_id) REFERENCES docs ON DELETE CASCADE
);
CREATE INDEX cards_closed ON cards (workspace_id, closed_at);

CREATE TABLE card_events (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workspace_id text NOT NULL,
  doc_id       text NOT NULL,
  card_id      text NOT NULL,
  type         text NOT NULL
               CHECK (type IN ('baseline', 'created', 'changed', 'deleted', 'restored')),
  at           timestamptz NOT NULL,
  -- The card after the event: title, status, assigneeIds, due.
  snapshot     jsonb NOT NULL,
  recorded_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX card_events_card ON card_events (workspace_id, doc_id, card_id, id);

CREATE FUNCTION refuse_history_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END $$;
CREATE TRIGGER card_events_append_only
  BEFORE UPDATE OR DELETE OR TRUNCATE ON card_events
  FOR EACH STATEMENT EXECUTE FUNCTION refuse_history_change();
CREATE TRIGGER audit_log_append_only
  BEFORE UPDATE OR DELETE OR TRUNCATE ON audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION refuse_history_change();

-- Slack ---------------------------------------------------------------------

CREATE TABLE slack_settings (
  workspace_id            text PRIMARY KEY REFERENCES workspaces ON DELETE CASCADE,
  enabled                 boolean NOT NULL DEFAULT false,
  bot_token_encrypted     text,
  summary_channel_id      text,
  updates_channel_id      text,
  morning_time            text NOT NULL DEFAULT '09:00',
  evening_time            text NOT NULL DEFAULT '18:00',
  morning_enabled         boolean NOT NULL DEFAULT true,
  evening_enabled         boolean NOT NULL DEFAULT true,
  dm_summary_enabled      boolean NOT NULL DEFAULT true,
  dm_task_updates_enabled boolean NOT NULL DEFAULT true,
  -- Summaries due before this moment are not sent afterwards.
  schedule_changed_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE slack_preferences (
  workspace_id    text NOT NULL REFERENCES workspaces ON DELETE CASCADE,
  user_id         text NOT NULL,
  slack_user_id   text,
  task_updates    boolean NOT NULL DEFAULT true,
  morning_summary boolean NOT NULL DEFAULT true,
  evening_summary boolean NOT NULL DEFAULT true,
  PRIMARY KEY (workspace_id, user_id)
);

CREATE TABLE slack_members (
  workspace_id  text NOT NULL REFERENCES workspaces ON DELETE CASCADE,
  slack_user_id text NOT NULL,
  name          text NOT NULL,
  display_name  text,
  email         text,
  title         text,
  avatar_url    text,
  timezone      text,
  synced_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, slack_user_id)
);

-- One row per change and receiver. `sending` is stored before Slack is called,
-- so a crash can lose a message but never repeats one.
CREATE TABLE outbox (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workspace_id    text NOT NULL REFERENCES workspaces ON DELETE CASCADE,
  target          text NOT NULL, -- `user:<AFFiNE user id>` or `channel`
  doc_id          text NOT NULL,
  card_id         text NOT NULL,
  kind            text NOT NULL,
  before          jsonb,
  after           jsonb,
  created_at      timestamptz NOT NULL DEFAULT now(),
  state           text NOT NULL DEFAULT 'pending'
                  CHECK (state IN ('pending', 'sending', 'sent', 'dropped', 'failed', 'unknown')),
  attempts        integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  settled_at      timestamptz
);
CREATE INDEX outbox_open ON outbox (workspace_id, target) WHERE state IN ('pending', 'sending');

CREATE TABLE summary_deliveries (
  workspace_id    text NOT NULL REFERENCES workspaces ON DELETE CASCADE,
  kind            text NOT NULL CHECK (kind IN ('morning', 'evening')),
  local_date      date NOT NULL,
  target          text NOT NULL,
  state           text NOT NULL
                  CHECK (state IN ('retry', 'sending', 'sent', 'dropped', 'failed', 'unknown')),
  attempts        integer NOT NULL DEFAULT 1,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, kind, local_date, target)
);

-- MCP -----------------------------------------------------------------------

CREATE TABLE mcp_tokens (
  id                uuid PRIMARY KEY,
  workspace_id      text NOT NULL REFERENCES workspaces ON DELETE CASCADE,
  user_id           text NOT NULL,
  name              text NOT NULL,
  scope             text NOT NULL CHECK (scope IN ('read', 'read_write')),
  token_hash        bytea NOT NULL UNIQUE,
  hint              text NOT NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  expires_at        timestamptz NOT NULL,
  last_used_at      timestamptz,
  revoked_at        timestamptz,
  revoked_reason    text,
  -- The AFFiNE device session this token acts through. The refresh token is
  -- encrypted with a key derived from the server key AND the MCP token.
  affine_session_id text NOT NULL,
  refresh_encrypted text,
  refresh_attempt   uuid
);
CREATE INDEX mcp_tokens_user ON mcp_tokens (workspace_id, user_id);
