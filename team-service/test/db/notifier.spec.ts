import { randomBytes } from 'node:crypto';

import { DateTime } from 'luxon';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createRegistry } from '../../src/access/registry.js';
import { AccessService } from '../../src/access/service.js';
import { AffineError, type DocAccess } from '../../src/affine/api.js';
import { AssigneeNames } from '../../src/assignees/service.js';
import { loadConfig } from '../../src/config.js';
import type { Database } from '../../src/db/index.js';
import { silentLogger } from '../../src/log.js';
import { SlackService } from '../../src/slack/service.js';
import { Notifier } from '../../src/worker/notifier.js';
import { freshDatabase } from '../helpers/db.js';
import { FAKE_TOKEN, startFakeSlack } from '../helpers/fake-slack.js';

const WS = 'ws';
const MEMBERS = [
  {
    id: 'u1',
    name: 'Asha',
    email: 'asha@example.test',
    avatarUrl: null,
    role: 'Collaborator' as const,
  },
  {
    id: 'u2',
    name: 'Ravi',
    email: 'ravi@example.test',
    avatarUrl: null,
    role: 'Collaborator' as const,
  },
];
let db: Database;
let slack: Awaited<ReturnType<typeof startFakeSlack>>;
let service: SlackService;
let access: AccessService;
/** What AFFiNE says now. The stored flags may be older. */
let roles: Record<string, () => DocAccess>;
const OPEN: DocAccess = { defaultRole: 'Manager', grants: [] };
const PRIVATE: DocAccess = {
  defaultRole: 'None',
  grants: [{ userId: 'u2', role: 'Reader' }],
};
const make = () =>
  new Notifier({
    config: {
      PUBLIC_URL: 'https://a.test',
      NOTIFY_GROUP_MS: 60_000,
      NOTIFY_TICK_MS: 3_600_000,
    },
    db,
    bot: { members: async () => MEMBERS },
    docAccess: async (_ws, docId) => roles[docId]!(),
    slack: service,
    names: new AssigneeNames(db, 'bot@example.test'),
    access,
    log: silentLogger,
  });

beforeAll(async () => {
  db = await freshDatabase();
});
afterAll(() => db.close());

beforeEach(async () => {
  await db.query('TRUNCATE workspaces CASCADE');
  roles = { open: () => OPEN, secret: () => PRIVATE };
  await slack?.close();
  slack = await startFakeSlack([
    { id: 'U00000001', name: 'Asha', email: 'asha@example.test' },
    { id: 'U00000002', name: 'Ravi', email: 'ravi@example.test' },
  ]);
  const config = loadConfig({
    DATABASE_URL: 'x',
    AFFINE_URL: 'http://localhost',
    PUBLIC_URL: 'https://a.test',
    AFFINE_BOT_EMAIL: 'bot@example.test',
    AFFINE_BOT_PASSWORD: 'x',
    AFFINE_WORKSPACE_IDS: WS,
    TEAM_SERVICE_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    SLACK_API_URL: slack.url,
  });
  service = new SlackService(db, config);
  access = new AccessService(db, createRegistry());
  await service.updateSettings(WS, 'u1', {
    enabled: true,
    botToken: FAKE_TOKEN,
    summaryChannelId: '#team-tasks',
    updatesChannelId: 'task-updates',
  });
  await db.query(
    "UPDATE slack_settings SET schedule_changed_at = '2020-01-01'"
  );
  await addDoc('open', true, []);
  await addDoc('secret', false, ['u2']);
  slack.state.posts.length = 0;
});
afterAll(() => slack.close());

const addDoc = (id: string, open: boolean, readers: string[]) =>
  db.query(
    `INSERT INTO docs (workspace_id, doc_id, storage_id, is_board, open_to_all, reader_ids)
     VALUES ($1, $2, $2, true, $3, $4)`,
    [WS, id, open, readers]
  );
const queue = (target: string, docId: string, title: string, ageMs = 61_000) =>
  db.query(
    `INSERT INTO outbox (workspace_id, target, doc_id, card_id, kind, after, created_at)
     VALUES ($1, $2, $3, $4, 'created', $5, now() - $6 * interval '1 millisecond')`,
    [
      WS,
      target,
      docId,
      title,
      JSON.stringify({
        title,
        status: 'To do',
        assigneeIds: ['u1', 'u2'],
        due: null,
        fields: {},
      }),
      ageMs,
    ]
  );
const states = async () =>
  (await db.query('SELECT state FROM outbox ORDER BY id')).rows.map(
    ({ state }) => state
  );
const texts = (channel: string) =>
  slack.state.posts
    .filter(post => post.channel === channel)
    .map(({ text }) => text);

describe('changes', () => {
  it('go out together, once, a minute after the first', async () => {
    const notifier = make();
    await queue('user:u1', 'open', 'One', 10_000);
    await notifier.tick();
    expect(slack.state.posts).toEqual([]);
    await db.query(
      "UPDATE outbox SET created_at = now() - interval '61 seconds'"
    );
    await queue('user:u1', 'open', 'Two', 5_000);
    await notifier.tick();
    await notifier.tick();
    await make().tick();
    expect(texts('U00000001')).toHaveLength(1);
    expect(texts('U00000001')[0]).toMatch(/One[\s\S]*Two/);
    expect(await states()).toEqual(['sent', 'sent']);
  });

  it('never show a private doc to others or in a channel', async () => {
    await queue('user:u1', 'secret', 'Hush');
    await queue('user:u2', 'secret', 'Hush');
    await queue('channel', 'secret', 'Hush');
    await queue('channel', 'open', 'Fine');
    await make().tick();
    expect(texts('U00000001')).toEqual([]);
    expect(texts('U00000002')[0]).toContain('Hush');
    expect(texts('C0UPDATES1')).toHaveLength(1);
    expect(texts('C0UPDATES1')[0]).not.toContain('Hush');
  });

  it('follow the roles of this moment, not the stored ones', async () => {
    await queue('channel', 'open', 'A');
    await queue('user:u1', 'open', 'A');
    await queue('user:u2', 'open', 'A');
    roles.open = () => PRIVATE;
    await make().tick();
    expect(slack.state.posts.map(({ channel }) => channel)).toEqual([
      'U00000002',
    ]);
  });

  it('wait while AFFiNE does not answer, and are dropped when it says no', async () => {
    await queue('channel', 'open', 'A');
    roles.open = () => {
      throw new AffineError('UNREACHABLE', 503, 'down');
    };
    await make().tick();
    expect(await states()).toEqual(['pending']);
    roles.open = () => {
      throw new AffineError('DOC_ACTION_DENIED', 403, 'no');
    };
    await db.query('UPDATE outbox SET next_attempt_at = now()');
    await make().tick();
    expect(await states()).toEqual(['dropped']);
    expect(slack.state.posts).toEqual([]);
  });

  it('respect who left, who opted out and who was denied', async () => {
    await queue('user:gone', 'open', 'A');
    await queue('user:u1', 'open', 'B');
    await queue('user:u2', 'open', 'C');
    await service.updatePreference(
      WS,
      { id: 'u1', email: 'asha@example.test' },
      { taskUpdates: false }
    );
    await access.setPolicy(WS, 'u1', 'slack.personal', {
      allowedRoles: ['Collaborator'],
      allowedUserIds: [],
      deniedUserIds: ['u2'],
    });
    await make().tick();
    expect(slack.state.posts).toEqual([]);
    expect(await states()).toEqual(['dropped', 'dropped', 'dropped']);
  });

  it('are not repeated after a crash in the middle of sending', async () => {
    await queue('user:u1', 'open', 'A');
    await db.query("UPDATE outbox SET state = 'sending'");
    const notifier = make();
    await notifier.start();
    await notifier.tick();
    await notifier.stop();
    expect(slack.state.posts).toEqual([]);
    expect(await states()).toEqual(['unknown']);
  });

  it('are tried again later when Slack was busy', async () => {
    await queue('user:u1', 'open', 'A');
    slack.state.failNext.push({ status: 429, retryAfter: 300 });
    await make().tick();
    expect(await states()).toEqual(['pending']);
    const { rows } = await db.query(
      'SELECT extract(epoch FROM next_attempt_at - now()) AS wait FROM outbox'
    );
    expect(Number(rows[0]!.wait)).toBeGreaterThan(290);
    await make().tick();
    expect(slack.state.posts).toEqual([]);
  });
});

describe('summaries', () => {
  const morning = DateTime.fromISO('2027-01-10T09:01:00', {
    zone: 'Asia/Kolkata',
  }).toMillis();
  const addCard = (docId: string, title: string, assignee: string) =>
    db.query(
      `INSERT INTO cards (workspace_id, doc_id, card_id, board_id, title, status, assignee_ids, done, first_seen_at, last_seen_at)
       VALUES ($1, $2, $3, 'b', $3, 'To do', $4, false, now(), now())`,
      [WS, docId, title, [assignee]]
    );

  beforeEach(async () => {
    await addCard('open', 'Visible', 'u1');
    await addCard('secret', 'Hush', 'u2');
  });

  it('wait for the first look at the boards', async () => {
    await make().tick(morning);
    expect(slack.state.posts).toEqual([]);
  });

  it('go out once a day, however often the service starts', async () => {
    await db.query('UPDATE workspaces SET last_synced_at = now()');
    await Promise.all([make().tick(morning), make().tick(morning)]);
    await make().tick(morning + 60_000);
    expect(texts('C0SUMMARY1')).toHaveLength(1);
    expect(texts('C0SUMMARY1')[0]).toContain('1 open');
    expect(texts('C0SUMMARY1')[0]).not.toContain('Hush');
    expect(texts('U00000001')).toHaveLength(1);
    expect(texts('U00000001')[0]).toContain('Visible');
    // Ravi can open the private doc, so his own summary may name it.
    expect(texts('U00000002')).toHaveLength(1);
    expect(texts('U00000002')[0]).toContain('Hush');
    await make().tick(morning + 86_400_000);
    expect(texts('C0SUMMARY1')).toHaveLength(2);
  });

  it('come as tables, and as text when Slack refuses tables', async () => {
    await db.query('UPDATE workspaces SET last_synced_at = now()');
    await make().tick(morning);
    const post = slack.state.posts.find(
      ({ channel }) => channel === 'C0SUMMARY1'
    )!;
    expect(post.blocks!.some(({ type }) => type === 'table')).toBe(true);
    expect(post.text).toContain('Team morning summary');

    slack.state.posts.length = 0;
    slack.state.refuseBlocks = 'invalid_blocks';
    await make().tick(morning + 86_400_000);
    expect(slack.state.posts).toHaveLength(3);
    expect(slack.state.posts.every(({ blocks }) => blocks === undefined)).toBe(
      true
    );
    expect(texts('C0SUMMARY1')[0]).toContain('Visible');
    const { rows } = await db.query(
      'SELECT DISTINCT state FROM summary_deliveries'
    );
    expect(rows).toEqual([{ state: 'sent' }]);
  });

  it('are not sent again as text when the answer was lost', async () => {
    await db.query('UPDATE workspaces SET last_synced_at = now()');
    await db.query('UPDATE slack_settings SET dm_summary_enabled = false');
    slack.state.failNext.push({ status: 502 });
    await make().tick(morning);
    expect(slack.state.posts).toEqual([]);
    const { rows } = await db.query('SELECT state FROM summary_deliveries');
    expect(rows).toEqual([{ state: 'unknown' }]);
  });

  it('take a day off', async () => {
    await db.query('UPDATE workspaces SET last_synced_at = now()');
    // 10 January 2027 is a Sunday.
    expect(
      await service.updateSettings(WS, 'u1', { daysOff: [7, 6, 7] })
    ).toMatchObject({ daysOff: [6, 7], channelShows: 'high' });
    await db.query(
      "UPDATE slack_settings SET schedule_changed_at = '2020-01-01'"
    );
    await make().tick(morning);
    expect(slack.state.posts).toEqual([]);
    await make().tick(morning + 86_400_000);
    expect(texts('C0SUMMARY1')).toHaveLength(1);
  });

  it('are off when switched off', async () => {
    await db.query('UPDATE workspaces SET last_synced_at = now()');
    await db.query('UPDATE slack_settings SET morning_enabled = false');
    await make().tick(morning);
    expect(slack.state.posts).toEqual([]);
  });
});

describe('names on boards', () => {
  const names = () => new AssigneeNames(db, 'bot@example.test');
  const change = (title: string, assigneeIds: string[], target: string) =>
    db.query(
      `INSERT INTO outbox (workspace_id, target, doc_id, card_id, kind, after, created_at)
       VALUES ($1, $2, 'open', $3, 'created', $4, now() - interval '61 seconds')`,
      [
        WS,
        target,
        title,
        JSON.stringify({
          title,
          status: 'Todo',
          assigneeIds,
          due: null,
          fields: {},
        }),
      ]
    );

  it('reach the member they mean, in one message with the rest', async () => {
    await change('ByName', ['name:Asha Ma’am'], 'user:name:Asha Ma’am');
    await change('ById', ['u1'], 'user:u1');
    await change('Unknown', ['name:Alex SIr'], 'user:name:Alex SIr');
    await change('Unknown', ['name:Alex SIr'], 'channel');
    await make().tick();
    expect(texts('U00000001')).toHaveLength(1);
    expect(texts('U00000001')[0]).toMatch(
      /ByName>: new task, Todo, assigned to you[\s\S]*ById/
    );
    expect(texts('U00000002')).toEqual([]);
    expect(texts('C0UPDATES1')[0]).toContain('for Alex SIr');
    expect(await states()).toEqual(['sent', 'sent', 'dropped', 'sent']);
  });

  it('follow what an admin decided', async () => {
    await names().choose(WS, 'admin', 'Alex SIr', 'u2');
    await names().choose(WS, 'admin', 'Asha', null);
    await change('K', ['name:Alex SIr'], 'user:name:Alex SIr');
    await change('A', ['name:Asha'], 'user:name:Asha');
    await make().tick();
    expect(slack.state.posts.map(({ channel }) => channel)).toEqual([
      'U00000002',
    ]);
    await names().clear(WS, 'admin', 'alex  sir');
    expect(await names().list(WS, MEMBERS, [])).toEqual([
      {
        name: 'Asha',
        userId: null,
        userName: null,
        source: 'manual',
        candidates: [],
      },
    ]);
  });

  it('never mean the bot', async () => {
    const bot = {
      ...MEMBERS[0]!,
      id: 'b',
      name: 'Robin',
      email: 'Bot@example.test',
    };
    const resolver = await names().resolver(WS, [...MEMBERS, bot]);
    expect(resolver.match('Robin').userId).toBeNull();
  });

  it('do not open private docs', async () => {
    await db.query("UPDATE outbox SET state = 'dropped'");
    await queue('user:name:Asha', 'secret', 'Hush');
    await make().tick();
    expect(slack.state.posts).toEqual([]);
  });
});

describe('settings', () => {
  it('store the token encrypted and never return it', async () => {
    const settings = await service.settings(WS);
    expect(settings).toMatchObject({
      hasBotToken: true,
      summaryChannelId: 'C0SUMMARY1',
      updatesChannelId: 'C0UPDATES1',
    });
    expect(JSON.stringify(settings)).not.toContain('xoxb');
    const { rows } = await db.query(
      "SELECT coalesce(string_agg(s::text, ''), '') || (SELECT string_agg(a::text, '') FROM audit_log a) AS dump FROM slack_settings s"
    );
    expect(rows[0]!.dump).not.toContain('fake-token');
  });

  it('keep the old token when the new one does not work', async () => {
    await expect(
      service.updateSettings(WS, 'u1', { botToken: 'xoxb-something-else-1' })
    ).rejects.toThrow(/does not accept/);
    await expect(service.sendTest(WS)).resolves.toBeUndefined();
  });

  it('say whether a person was matched by hand or by email', async () => {
    await service.syncMembers(WS, 'u1');
    const matches = async (members: Parameters<typeof service.members>[1]) =>
      (await service.members(WS, members)).map(
        ({ name, affineUserId, linked }) => [name, affineUserId, linked]
      );
    expect(await matches(MEMBERS)).toEqual([
      ['Asha', 'u1', false],
      ['Ravi', 'u2', false],
    ]);
    await service.link(WS, 'u1', 'u2', 'U00000001');
    expect(await matches(MEMBERS)).toEqual([
      ['Asha', 'u2', true],
      ['Ravi', 'u2', false],
    ]);
    // The linked person left: messages follow the email again, so show that.
    expect(await matches([MEMBERS[0]!])).toEqual([
      ['Asha', 'u1', false],
      ['Ravi', null, false],
    ]);
  });

  it('do not let people send their messages to somebody else', async () => {
    const asha = { id: 'u1', email: 'asha@example.test' };
    await expect(
      service.updatePreference(WS, asha, { slackUserId: 'U00000002' })
    ).rejects.toThrow(/another email/);
    await expect(
      service.updatePreference(WS, asha, { slackUserId: 'U00000001' })
    ).resolves.toMatchObject({
      slackUserId: 'U00000001',
    });
  });
});
