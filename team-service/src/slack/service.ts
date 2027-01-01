import { audit } from '../access/service.js';
import type { Member } from '../affine/api.js';
import { type Config, fallbackSlackToken } from '../config.js';
import { decrypt, encrypt, sha256 } from '../crypto.js';
import {
  type Database,
  ensureWorkspace,
  type Queryable,
  type Row,
} from '../db/index.js';
import { ApiError, badRequest, forbidden, notFound } from '../errors.js';
import { SlackClient, SlackError, type SlackUser } from './client.js';
import { isTime, isTimezone } from './schedule.js';
import type { ChannelShows } from './summary.js';

export interface SlackSettings {
  enabled: boolean;
  hasBotToken: boolean;
  summaryChannelId: string | null;
  updatesChannelId: string | null;
  timezone: string;
  morningTime: string;
  eveningTime: string;
  morningEnabled: boolean;
  eveningEnabled: boolean;
  dmSummaryEnabled: boolean;
  dmTaskUpdatesEnabled: boolean;
  /** Open tasks the summary channel names. The others are counted. */
  channelShows: ChannelShows;
  /** Days without summaries. 1 is Monday, 7 is Sunday. */
  daysOff: number[];
}

export type SlackSettingsInput = Partial<Omit<SlackSettings, 'hasBotToken'>> & {
  /** `null` or an empty text removes the stored token. */
  botToken?: string | null;
};

export interface SlackPreference {
  slackUserId: string | null;
  taskUpdates: boolean;
  morningSummary: boolean;
  eveningSummary: boolean;
}

export interface SlackMember {
  slackUserId: string;
  name: string;
  displayName: string | null;
  email: string | null;
  title: string | null;
  avatarUrl: string | null;
  timezone: string | null;
  affineUserId: string | null;
  affineName: string | null;
  /** Matched by a link that a person chose. `false`: by email, or not at all. */
  linked: boolean;
}

const COLUMNS = {
  enabled: 'enabled',
  summaryChannelId: 'summary_channel_id',
  updatesChannelId: 'updates_channel_id',
  morningTime: 'morning_time',
  eveningTime: 'evening_time',
  morningEnabled: 'morning_enabled',
  eveningEnabled: 'evening_enabled',
  dmSummaryEnabled: 'dm_summary_enabled',
  dmTaskUpdatesEnabled: 'dm_task_updates_enabled',
  channelShows: 'channel_shows',
  daysOff: 'days_off',
} as const;

const HINTS: Record<string, string> = {
  invalid_auth: 'Slack does not accept the bot token.',
  not_authed: 'Slack does not accept the bot token.',
  account_inactive: 'The Slack app was removed. Install it again.',
  token_revoked: 'The bot token was revoked. Install the Slack app again.',
  missing_scope:
    'The Slack app lacks a permission. Check its scopes and reinstall it.',
  channel_not_found:
    'Slack does not know this channel. Invite the app to private channels first.',
  not_in_channel: 'Invite the app to the channel first: /invite @your-app',
  is_archived: 'This channel is archived.',
  ratelimited: 'Slack asks to slow down. Try again in a minute.',
  unreachable: 'Slack could not be reached. Try again.',
};

/** Turns a Slack problem into an answer for a person. Never holds the token. */
export const slackProblem = (error: unknown) =>
  error instanceof SlackError
    ? new ApiError(
        error.outcome === 'no' ? 400 : 503,
        'SLACK_ERROR',
        HINTS[error.code] ?? `Slack refused this: ${error.code}`
      )
    : error;

const tokenContext = (workspaceId: string) => `slack-token:${workspaceId}`;

export class SlackService {
  private readonly clients = new Map<string, SlackClient>();

  constructor(
    private readonly db: Database,
    private readonly config: Config
  ) {}

  private row(workspaceId: string, db: Queryable = this.db) {
    return db
      .query('SELECT * FROM slack_settings WHERE workspace_id = $1', [
        workspaceId,
      ])
      .then(({ rows }) => rows[0] as Row | undefined);
  }

  private tokenOf(
    workspaceId: string,
    row: Row | undefined
  ): string | undefined {
    if (!row?.bot_token_encrypted)
      return fallbackSlackToken(this.config, workspaceId);
    const {
      TEAM_SERVICE_ENCRYPTION_KEY: key,
      TEAM_SERVICE_ENCRYPTION_KEY_PREVIOUS: old,
    } = this.config;
    return decrypt(
      old ? [key, old] : [key],
      tokenContext(workspaceId),
      row.bot_token_encrypted
    );
  }

  private clientFor(token: string) {
    const key = sha256(token).toString('hex');
    let client = this.clients.get(key);
    if (!client) {
      client = new SlackClient(token, this.config.SLACK_API_URL);
      this.clients.set(key, client);
    }
    return client;
  }

  async client(workspaceId: string): Promise<SlackClient> {
    const token = this.tokenOf(workspaceId, await this.row(workspaceId));
    if (!token) throw badRequest('Save the bot token of the Slack app first.');
    return this.clientFor(token);
  }

  async settings(workspaceId: string): Promise<SlackSettings> {
    const [row, { rows }] = await Promise.all([
      this.row(workspaceId),
      this.db.query('SELECT timezone FROM workspaces WHERE workspace_id = $1', [
        workspaceId,
      ]),
    ]);
    return {
      enabled: row?.enabled ?? false,
      hasBotToken: Boolean(
        row?.bot_token_encrypted || fallbackSlackToken(this.config, workspaceId)
      ),
      summaryChannelId: row?.summary_channel_id ?? null,
      updatesChannelId: row?.updates_channel_id ?? null,
      timezone: rows[0]?.timezone ?? 'Asia/Kolkata',
      morningTime: row?.morning_time ?? '09:00',
      eveningTime: row?.evening_time ?? '18:00',
      morningEnabled: row?.morning_enabled ?? true,
      eveningEnabled: row?.evening_enabled ?? true,
      dmSummaryEnabled: row?.dm_summary_enabled ?? true,
      dmTaskUpdatesEnabled: row?.dm_task_updates_enabled ?? true,
      channelShows: row?.channel_shows ?? 'high',
      daysOff: row?.days_off ?? [],
    };
  }

  async updateSettings(
    workspaceId: string,
    actorId: string,
    input: SlackSettingsInput
  ) {
    for (const time of [input.morningTime, input.eveningTime]) {
      if (time !== undefined && !isTime(time))
        throw badRequest('Times look like 09:00.');
    }
    if (input.timezone !== undefined && !isTimezone(input.timezone)) {
      throw badRequest('This is not a known time zone. Example: Asia/Kolkata');
    }
    const before = await this.settings(workspaceId);
    const values: Record<string, unknown> = {};
    for (const [name, column] of Object.entries(COLUMNS)) {
      const value = input[name as keyof typeof COLUMNS];
      if (value !== undefined) values[column] = value;
    }
    if (input.daysOff) {
      values.days_off = [...new Set(input.daysOff)].sort((a, b) => a - b);
    }

    // Read only when it is needed: a new token must be accepted even when the
    // stored one cannot be decrypted any more.
    let token: string | undefined;
    if (input.botToken !== undefined) {
      const fresh = input.botToken?.trim();
      if (fresh) {
        if (!/^xoxb-[A-Za-z0-9-]{10,300}$/.test(fresh)) {
          throw badRequest('A bot token starts with xoxb-.');
        }
        await this.clientFor(fresh).test().catch(rethrow);
        values.bot_token_encrypted = encrypt(
          this.config.TEAM_SERVICE_ENCRYPTION_KEY,
          tokenContext(workspaceId),
          fresh
        );
        token = fresh;
      } else {
        values.bot_token_encrypted = null;
        token = fallbackSlackToken(this.config, workspaceId);
      }
    }
    for (const [name, column] of [
      ['summaryChannelId', COLUMNS.summaryChannelId],
      ['updatesChannelId', COLUMNS.updatesChannelId],
    ] as const) {
      const channel = input[name]?.trim();
      if (channel === undefined && input[name] === undefined) continue;
      if (!channel) {
        values[column] = null;
        continue;
      }
      if (channel === before[name] && input.botToken === undefined) {
        delete values[column];
        continue;
      }
      token ??= this.tokenOf(workspaceId, await this.row(workspaceId));
      if (!token) throw badRequest('Save the bot token before the channel.');
      values[column] = await this.clientFor(token)
        .findChannel(channel)
        .catch(rethrow);
    }

    const scheduleChanged = (
      [
        'enabled',
        'timezone',
        'morningTime',
        'eveningTime',
        'morningEnabled',
        'eveningEnabled',
        'daysOff',
      ] as const
    ).some(
      name =>
        input[name] !== undefined &&
        String(input[name]) !== String(before[name])
    );
    if (scheduleChanged) values.schedule_changed_at = new Date();

    await this.db.transaction(async tx => {
      await ensureWorkspace(tx, workspaceId);
      await tx.query(
        'INSERT INTO slack_settings (workspace_id) VALUES ($1) ON CONFLICT DO NOTHING',
        [workspaceId]
      );
      const columns = Object.keys(values);
      if (columns.length) {
        // Column names come from the fixed lists above, never from the caller.
        await tx.query(
          `UPDATE slack_settings SET ${columns.map((c, i) => `${c} = $${i + 2}`).join(', ')}
           WHERE workspace_id = $1`,
          [workspaceId, ...Object.values(values)]
        );
      }
      if (input.timezone !== undefined) {
        await tx.query(
          'UPDATE workspaces SET timezone = $2 WHERE workspace_id = $1',
          [workspaceId, input.timezone]
        );
      }
      const { botToken, ...rest } = input;
      await audit(tx, workspaceId, actorId, 'slack.settings', {
        ...rest,
        ...(botToken !== undefined && {
          botToken: botToken ? 'changed' : 'removed',
        }),
      });
    });
    return this.settings(workspaceId);
  }

  async sendTest(workspaceId: string) {
    const { summaryChannelId } = await this.settings(workspaceId);
    if (!summaryChannelId) throw badRequest('Choose a summary channel first.');
    const client = await this.client(workspaceId);
    await client
      .post(
        summaryChannelId,
        'Test message: Slack is connected to your AFFiNE workspace.'
      )
      .catch(rethrow);
  }

  // People ------------------------------------------------------------------

  /** Reads names and emails only. Nobody gets an account, invite or role. */
  async syncMembers(workspaceId: string, actorId: string, channel?: string) {
    const client = await this.client(workspaceId);
    const target =
      channel?.trim() || (await this.settings(workspaceId)).summaryChannelId;
    if (!target) throw badRequest('Choose a channel first.');
    const users = await client
      .findChannel(target)
      .then(id => client.channelMembers(id))
      .catch(rethrow);
    await this.db.transaction(async tx => {
      await ensureWorkspace(tx, workspaceId);
      await tx.query('DELETE FROM slack_members WHERE workspace_id = $1', [
        workspaceId,
      ]);
      for (const user of users) await this.storeMember(tx, workspaceId, user);
      await audit(tx, workspaceId, actorId, 'slack.members.sync', {
        count: users.length,
      });
    });
  }

  private storeMember(db: Queryable, workspaceId: string, user: SlackUser) {
    return db.query(
      `INSERT INTO slack_members
         (workspace_id, slack_user_id, name, display_name, email, title, avatar_url, timezone)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (workspace_id, slack_user_id) DO UPDATE SET
         name = excluded.name, display_name = excluded.display_name, email = excluded.email,
         title = excluded.title, avatar_url = excluded.avatar_url,
         timezone = excluded.timezone, synced_at = now()`,
      [
        workspaceId,
        user.id,
        user.name,
        user.displayName,
        user.email,
        user.title,
        user.avatarUrl,
        user.timezone,
      ]
    );
  }

  /** `members` are the AFFiNE members, as seen by whoever asks. */
  async members(
    workspaceId: string,
    members: Member[]
  ): Promise<SlackMember[]> {
    const [{ rows }, { rows: preferences }] = await Promise.all([
      this.db.query(
        'SELECT * FROM slack_members WHERE workspace_id = $1 ORDER BY name',
        [workspaceId]
      ),
      this.db.query(
        'SELECT user_id, slack_user_id FROM slack_preferences WHERE workspace_id = $1 AND slack_user_id IS NOT NULL',
        [workspaceId]
      ),
    ]);
    const linked = new Map(
      preferences.map(row => [row.slack_user_id, row.user_id])
    );
    return rows.map(row => {
      const userId = linked.get(row.slack_user_id);
      const byLink = members.find(({ id }) => id === userId);
      // The link of somebody who left does not count any more.
      const member =
        byLink ??
        (row.email
          ? members.find(({ email }) => email?.toLowerCase() === row.email)
          : undefined);
      return {
        slackUserId: row.slack_user_id,
        name: row.name,
        displayName: row.display_name,
        email: row.email,
        title: row.title,
        avatarUrl: row.avatar_url,
        timezone: row.timezone,
        affineUserId: member?.id ?? null,
        affineName: member?.name ?? null,
        linked: byLink !== undefined,
      };
    });
  }

  /** For people whose Slack and AFFiNE addresses differ. */
  async link(
    workspaceId: string,
    actorId: string,
    userId: string,
    slackUserId: string | null
  ) {
    if (slackUserId !== null) {
      const client = await this.client(workspaceId);
      const user = await client.getUser(slackUserId).catch(rethrow);
      if (!user.isPerson) throw notFound('Slack does not know this person.');
    }
    await this.db.transaction(async tx => {
      await ensureWorkspace(tx, workspaceId);
      if (slackUserId !== null) {
        await tx.query(
          'UPDATE slack_preferences SET slack_user_id = NULL WHERE workspace_id = $1 AND slack_user_id = $2',
          [workspaceId, slackUserId]
        );
      }
      await tx.query(
        `INSERT INTO slack_preferences (workspace_id, user_id, slack_user_id) VALUES ($1, $2, $3)
         ON CONFLICT (workspace_id, user_id) DO UPDATE SET slack_user_id = excluded.slack_user_id`,
        [workspaceId, userId, slackUserId]
      );
      await audit(tx, workspaceId, actorId, 'slack.link', {
        userId,
        slackUserId,
      });
    });
  }

  async preference(
    workspaceId: string,
    userId: string
  ): Promise<SlackPreference> {
    const { rows } = await this.db.query(
      'SELECT * FROM slack_preferences WHERE workspace_id = $1 AND user_id = $2',
      [workspaceId, userId]
    );
    const row = rows[0];
    return {
      slackUserId: row?.slack_user_id ?? null,
      taskUpdates: row?.task_updates ?? true,
      morningSummary: row?.morning_summary ?? true,
      eveningSummary: row?.evening_summary ?? true,
    };
  }

  async updatePreference(
    workspaceId: string,
    person: { id: string; email: string },
    input: Partial<SlackPreference>
  ) {
    const before = await this.preference(workspaceId, person.id);
    if (input.slackUserId && input.slackUserId !== before.slackUserId) {
      // Otherwise anybody could send their messages to somebody else.
      const client = await this.client(workspaceId);
      const user = await client.getUser(input.slackUserId).catch(rethrow);
      if (!user.isPerson || user.email !== person.email.toLowerCase()) {
        throw forbidden(
          'This Slack member has another email address than you. Ask an admin to link you.'
        );
      }
    }
    const next = { ...before, ...input };
    await this.db.transaction(async tx => {
      await ensureWorkspace(tx, workspaceId);
      await tx.query(
        `INSERT INTO slack_preferences
           (workspace_id, user_id, slack_user_id, task_updates, morning_summary, evening_summary)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (workspace_id, user_id) DO UPDATE SET
           slack_user_id = excluded.slack_user_id, task_updates = excluded.task_updates,
           morning_summary = excluded.morning_summary, evening_summary = excluded.evening_summary`,
        [
          workspaceId,
          person.id,
          next.slackUserId || null,
          next.taskUpdates,
          next.morningSummary,
          next.eveningSummary,
        ]
      );
    });
    return this.preference(workspaceId, person.id);
  }

  /** The other way round. More than one: the account is not clear. */
  async memberIdsOf(
    workspaceId: string,
    slackUserId: string,
    members: Member[]
  ): Promise<string[]> {
    const { rows } = await this.db.query(
      'SELECT user_id FROM slack_preferences WHERE workspace_id = $1 AND slack_user_id = $2',
      [workspaceId, slackUserId]
    );
    const linked = new Set(rows.map(row => row.user_id as string));
    const byLink = members.filter(({ id }) => linked.has(id));
    if (byLink.length) return byLink.map(({ id }) => id);
    // Asked now: a stored address may belong to somebody else by today.
    const user = await (await this.client(workspaceId)).getUser(slackUserId);
    if (!user.isPerson || !user.email) return [];
    const found: string[] = [];
    for (const member of members) {
      if (member.email?.toLowerCase() !== user.email) continue;
      // Linked by hand to another Slack account: that one counts.
      const { slackUserId: other } = await this.preference(
        workspaceId,
        member.id
      );
      if (!other) found.push(member.id);
    }
    return found;
  }

  /** The Slack account of a member: linked by hand, or with the same email. */
  async slackUserOf(
    workspaceId: string,
    member: Member
  ): Promise<string | null> {
    const { slackUserId } = await this.preference(workspaceId, member.id);
    if (slackUserId) return slackUserId;
    const email = member.email?.toLowerCase();
    if (!email) return null;
    const { rows } = await this.db.query(
      'SELECT slack_user_id FROM slack_members WHERE workspace_id = $1 AND email = $2',
      [workspaceId, email]
    );
    if (rows[0]) return rows[0].slack_user_id;
    const user = await (await this.client(workspaceId)).findUserByEmail(email);
    if (user) await this.storeMember(this.db, workspaceId, user);
    return user?.id ?? null;
  }
}

function rethrow(error: unknown): never {
  throw slackProblem(error);
}
