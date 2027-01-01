import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { SlackClient, SlackError } from '../../src/slack/client.js';
import {
  changesMessage,
  type MessageContext,
  netChanges,
  type QueuedChange,
  type SummaryCard,
  summaryMessage,
} from '../../src/slack/messages.js';
import {
  dueSummaries,
  isTime,
  isTimezone,
  type Schedule,
} from '../../src/slack/schedule.js';
import { slackProblem } from '../../src/slack/service.js';
import { cardLink, escapeSlack, joinLines } from '../../src/slack/text.js';
import { FAKE_TOKEN, startFakeSlack } from '../helpers/fake-slack.js';

const at = (text: string) => Date.parse(`${text}+05:30`);

describe('text for Slack', () => {
  it('cannot mention, link or start a new line', () => {
    expect(escapeSlack('<!channel> <@U1> & <https://x|y>\n*Hi*')).toBe(
      '&lt;!channel&gt; &lt;@U1&gt; &amp; &lt;https://x|y&gt; *Hi*'
    );
    expect(escapeSlack('a\u202eb')).toBe('a b');
  });

  it('cuts before escaping and between characters', () => {
    expect(escapeSlack('&'.repeat(5), 2)).toBe('&amp;&amp;…');
    expect(escapeSlack('😀😀😀', 2)).toBe('😀😀…');
  });

  it('builds links that a title cannot break', () => {
    const link = cardLink('https://a.test', {
      workspaceId: 'w',
      docId: 'd|x>',
      cardId: 'c&d',
      title: 'a>|b',
    });
    expect(link).toBe(
      '<https://a.test/workspace/w/d%7Cx%3E?blockIds=c%26d|a&gt;|b>'
    );
  });

  it('counts lines that do not fit', () => {
    expect(joinLines(['aaaa', 'bbbb', 'cccc'], 10)).toBe(
      'aaaa\nbbbb\n…and 1 more lines'
    );
  });
});

const context: MessageContext = {
  workspaceId: 'w',
  publicUrl: 'https://a.test',
  zone: 'Asia/Kolkata',
  nameOf: id => ({ u1: 'Asha', u2: 'Ravi <b>' })[id] ?? 'former member',
};
const state = (input: object = {}) => ({
  title: 'Task',
  status: 'To do',
  assigneeIds: ['u1'],
  due: null,
  fields: {},
  ...input,
});
const change = (
  before: any,
  after: any,
  kind: any = 'changed',
  cardId = 'c1'
): QueuedChange => ({
  docId: 'd',
  cardId,
  kind,
  before,
  after,
});

describe('messages about changes', () => {
  it('group edits of one card and drop what was undone', () => {
    const changes = netChanges([
      change(state(), state({ status: 'In progress' })),
      change(state({ status: 'In progress' }), state({ status: 'Done' })),
      change(state(), state({ title: 'x' }), 'changed', 'c2'),
      change(state({ title: 'x' }), state(), 'changed', 'c2'),
      change(null, state(), 'created', 'c3'),
      change(state(), null, 'deleted', 'c3'),
    ]);
    const text = changesMessage(changes, context, 'u1')!;
    expect(text.split('\n')).toEqual([
      '*Updates on your tasks*',
      '• <https://a.test/workspace/w/d?blockIds=c1|Task>: To do → Done',
    ]);
  });

  it('say what a change means for the reader', () => {
    const message = (before: any, after: any, reader?: string) =>
      changesMessage(netChanges([change(before, after)]), context, reader);
    expect(message(state({ assigneeIds: [] }), state(), 'u1')).toContain(
      'assigned to you'
    );
    expect(message(state(), state({ assigneeIds: [] }), 'u1')).toContain(
      'no longer assigned to you'
    );
    expect(
      message(state(), state({ assigneeIds: ['u1', 'u2'] }), 'u1')
    ).toContain('added Ravi &lt;b&gt;');
    expect(
      message(state(), state({ due: at('2027-01-05T00:00:00') }))
    ).toContain('due none → Tue 5 Jan');
    expect(message(state(), state({ fields: { Priority: 'High' } }))).toContain(
      'Priority: none → High'
    );
    expect(message(state(), null, 'u1')).toContain('Task: deleted');
    expect(message(state(), state(), 'u1')).toBeNull();
    // Not theirs: nothing, even if a row was queued by mistake.
    expect(
      message(
        state({ assigneeIds: ['u2'] }),
        state({ assigneeIds: ['u2'], status: 'Done' }),
        'u1'
      )
    ).toBeNull();
  });
});

describe('summaries', () => {
  const NOW = at('2027-01-10T18:00:00');
  const card = (input: Partial<SummaryCard>): SummaryCard => ({
    docId: 'd',
    cardId: 'c',
    title: 'Task',
    status: 'To do',
    statusRank: 0,
    priority: null,
    progress: null,
    closedFrom: null,
    assigneeIds: ['u1'],
    due: null,
    done: false,
    deleted: false,
    createdAt: null,
    closedAt: null,
    closedAssigneeIds: [],
    ...input,
  });
  const summary = {
    ...context,
    kind: 'evening' as const,
    now: NOW,
    dataAt: NOW,
    channelShows: 'high' as const,
  };
  const cards = [
    card({ title: 'Late', due: at('2027-01-08T00:00:00') }),
    card({ title: 'Now', due: at('2027-01-10T00:00:00'), assigneeIds: ['u2'] }),
    card({
      title: 'Finished',
      done: true,
      closedAt: NOW - 1000,
      closedAssigneeIds: ['u1'],
    }),
    card({ title: 'Free', assigneeIds: [] }),
  ];

  it('for the team', () => {
    const text = summaryMessage(cards, summary)!;
    expect(text).toContain('*Team evening summary, Sun 10 Jan*');
    expect(text).toContain(
      '3 open · 1 overdue · 1 due today · 1 unassigned · 1 closed today · 0 created today'
    );
    expect(text).toMatch(/Overdue \(1\)\*\n• .*Late/);
    expect(text).toContain('Asha 1 · Ravi &lt;b&gt; 1');
  });

  it('for one person', () => {
    const text = summaryMessage(cards, summary, 'u1')!;
    expect(text).toContain('Your evening summary');
    expect(text).toContain('Late');
    expect(text).not.toContain('Now');
    expect(text).not.toContain('Free');
    expect(summaryMessage(cards, summary, 'u3')).toBeNull();
  });

  it('say when the boards were not read for a while', () => {
    expect(
      summaryMessage(cards, { ...summary, dataAt: NOW - 3_600_000 })
    ).toContain('last read Sun 10 Jan, 17:00');
  });
});

describe('the schedule', () => {
  const schedule: Schedule = {
    timezone: 'Asia/Kolkata',
    morningTime: '09:00',
    eveningTime: '18:00',
    morningEnabled: true,
    eveningEnabled: true,
    daysOff: [],
    changedAt: 0,
  };

  it('sends every day in the local time, weekends too', () => {
    expect(dueSummaries(schedule, at('2027-01-10T08:59:59'))).toEqual([]);
    // 10 January 2027 is a Sunday.
    expect(dueSummaries(schedule, at('2027-01-10T09:00:00'))).toEqual([
      { kind: 'morning', localDate: '2027-01-10' },
    ]);
    expect(dueSummaries(schedule, at('2027-01-10T18:30:00'))).toEqual([
      { kind: 'evening', localDate: '2027-01-10' },
    ]);
  });

  it('catches up after a restart, but not for long', () => {
    expect(dueSummaries(schedule, at('2027-01-10T10:59:00'))).toHaveLength(1);
    expect(dueSummaries(schedule, at('2027-01-10T11:00:00'))).toEqual([]);
  });

  it('keeps the day of a summary that is sent after midnight', () => {
    const late = { ...schedule, eveningTime: '23:30' };
    expect(dueSummaries(late, at('2027-01-11T00:15:00'))).toEqual([
      { kind: 'evening', localDate: '2027-01-10' },
    ]);
  });

  it('can be switched off and does not send what was past when switched on', () => {
    const now = at('2027-01-10T09:30:00');
    expect(dueSummaries({ ...schedule, morningEnabled: false }, now)).toEqual(
      []
    );
    expect(
      dueSummaries({ ...schedule, changedAt: at('2027-01-10T09:20:00') }, now)
    ).toEqual([]);
  });

  it('accepts only real times and zones', () => {
    expect(['09:00', '23:59'].every(isTime)).toBe(true);
    expect(['9:00', '24:00', '09:60', ''].some(isTime)).toBe(false);
    expect(isTimezone('Asia/Kolkata')).toBe(true);
    expect(isTimezone('Mars/Base')).toBe(false);
    expect(isTimezone('')).toBe(false);
  });
});

describe('calls to Slack', () => {
  let slack: Awaited<ReturnType<typeof startFakeSlack>>;
  beforeEach(async () => {
    slack = await startFakeSlack([
      { id: 'U00000001', name: 'Asha', email: 'Asha@Example.test' },
    ]);
  });
  afterEach(() => slack.close());
  const client = () => new SlackClient(FAKE_TOKEN, slack.url);

  it('wait as long as Slack asks, also for the calls behind', async () => {
    slack.state.failNext.push({ status: 429, retryAfter: 1 });
    const started = Date.now();
    const caller = client();
    await Promise.all([caller.post('C1', 'one'), caller.post('C1', 'two')]);
    expect(Date.now() - started).toBeGreaterThanOrEqual(1000);
    expect(slack.state.posts.map(({ text }) => text)).toEqual(['one', 'two']);
  });

  it('give a long wait back to the caller', async () => {
    slack.state.failNext.push({ status: 429, retryAfter: 600 });
    const error = await client()
      .post('C1', 'x')
      .catch(e => e);
    expect(error).toMatchObject({ code: 'ratelimited', outcome: 'later' });
    expect(error.retryAfterMs).toBeGreaterThan(590_000);
    expect(slack.state.posts).toEqual([]);
  });

  it('never repeat a message whose answer was lost', async () => {
    slack.state.failNext.push({ status: 200, hangUp: true });
    await expect(client().post('C1', 'x')).rejects.toMatchObject({
      outcome: 'unknown',
    });
    slack.state.failNext.push({ status: 502 });
    await expect(client().post('C1', 'x')).rejects.toMatchObject({
      outcome: 'unknown',
    });
    expect(slack.state.calls).toHaveLength(2);
  });

  it('do repeat reading', async () => {
    slack.state.failNext.push({ status: 200, hangUp: true });
    await expect(
      client().findUserByEmail('Asha@Example.test')
    ).resolves.toMatchObject({
      id: 'U00000001',
      email: 'asha@example.test',
    });
  });

  it('find channels by name or id', async () => {
    await expect(client().findChannel('#team-tasks')).resolves.toBe(
      'C0SUMMARY1'
    );
    await expect(client().findChannel('C0UPDATES1')).resolves.toBe(
      'C0UPDATES1'
    );
    await expect(client().findChannel('nope')).rejects.toMatchObject({
      code: 'channel_not_found',
    });
  });

  it('never put the token into an error', async () => {
    const error = await new SlackClient('xoxb-wrong-secret', slack.url)
      .test()
      .catch(e => e);
    expect(error).toBeInstanceOf(SlackError);
    const shown = slackProblem(error) as Error;
    expect(JSON.stringify([error, error.stack, shown.message])).not.toContain(
      'wrong-secret'
    );
    expect(shown.message).toContain('does not accept the bot token');
  });
});
