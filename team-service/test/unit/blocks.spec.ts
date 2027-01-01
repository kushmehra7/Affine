import { describe, expect, it } from 'vitest';

import { nameId } from '../../src/assignees/names.js';
import { summaryBlocks } from '../../src/slack/blocks.js';
import {
  type SummaryCard,
  type SummaryContext,
  summaryMessage,
} from '../../src/slack/messages.js';
import { dueSummaries } from '../../src/slack/schedule.js';
import { problemWithBlocks } from '../helpers/fake-slack.js';

const NOW = Date.parse('2027-01-10T09:00:00+05:30');
let next = 0;
const card = (input: Partial<SummaryCard>): SummaryCard => ({
  docId: 'd',
  cardId: `c${++next}`,
  title: 'Task',
  status: 'Todo',
  statusRank: 6,
  priority: null,
  progress: null,
  assigneeIds: ['k'],
  due: null,
  done: false,
  deleted: false,
  createdAt: null,
  closedAt: null,
  closedAssigneeIds: [],
  closedFrom: null,
  ...input,
});
const context = (input: Partial<SummaryContext> = {}): SummaryContext => ({
  workspaceId: 'w',
  publicUrl: 'https://a.test',
  zone: 'Asia/Kolkata',
  nameOf: id => ({ k: 'Alex', n: 'Robin' })[id] ?? id.replace(/^name:/, ''),
  kind: 'morning',
  now: NOW,
  dataAt: NOW,
  channelShows: 'high',
  ...input,
});
const cell = (value: any): string =>
  value.type === 'raw_text' ? value.text : value.elements[0].elements[0].text;
const tables = (blocks: any[]) =>
  blocks
    .filter(({ type }) => type === 'table')
    .map(({ rows }) => rows.map((row: any[]) => row.map(cell)));

describe('the morning in the channel', () => {
  const cards = [
    card({
      title: 'Login',
      priority: 'High',
      status: 'In Progress',
      statusRank: 7,
      progress: 40,
    }),
    card({ title: 'Export', priority: 'HIGH', assigneeIds: [nameId('Ravi')] }),
    card({ title: 'Quiet', priority: 'Low' }),
    card({ title: 'Loose', priority: 'High', assigneeIds: [] }),
    card({ title: 'Old', priority: 'High', done: true }),
  ];

  it('has a table per person with the High tasks, and counts the rest', () => {
    const blocks = summaryBlocks(cards, context())!;
    expect(blocks[0]).toMatchObject({
      type: 'header',
      text: { type: 'plain_text', text: 'Team morning summary, Sun 10 Jan' },
    });
    expect(tables(blocks)).toEqual([
      [
        ['Task', 'Status', 'Progress'],
        ['Export', 'Todo', '–'],
      ],
      [
        ['Task', 'Status', 'Progress'],
        ['Login', 'In Progress', '40%'],
      ],
      [
        ['Task', 'Status', 'Progress'],
        ['Loose', 'Todo', '–'],
      ],
    ]);
    const text = JSON.stringify(blocks);
    expect(text).toContain('Ravi');
    expect(text).toContain('Unassigned');
    expect(text).toMatch(/1 other open task/);
    expect(text).not.toContain('Quiet');
    expect(problemWithBlocks(blocks)).toBeUndefined();
  });

  it('shows all open tasks when set so, with their priority', () => {
    const rows = tables(
      summaryBlocks(cards, context({ channelShows: 'all' }))!
    ).flat();
    expect(rows).toContainEqual(['Quiet', 'Low', 'Todo', '–']);
  });

  it('shows all tasks where nobody uses priorities', () => {
    expect(
      tables(summaryBlocks([card({ title: 'Plain' })], context())!).flat()
    ).toContainEqual(['Plain', '–', 'Todo', '–']);
  });

  it('says so when there is nothing important', () => {
    const blocks = summaryBlocks([card({ priority: 'Low' })], context())!;
    expect(tables(blocks)).toEqual([]);
    expect(JSON.stringify(blocks)).toContain('No open High priority tasks');
  });

  it('names the High tasks in the text for Slack without tables, too', () => {
    const text = summaryMessage(cards, context())!;
    expect(text).toMatch(/High priority \(3\)[\s\S]*Login/);
    expect(text).not.toContain('|Quiet>');
  });
});

describe('the morning for one person', () => {
  it('lists all their open tasks by priority, status and progress', () => {
    const mine = [
      card({ title: 'e', priority: null }),
      card({ title: 'd', priority: 'Low', due: NOW }),
      card({ title: 'c', priority: 'High', status: 'Todo', statusRank: 6 }),
      card({
        title: 'b',
        priority: 'High',
        status: 'Deploying',
        statusRank: 0,
        progress: 10,
      }),
      card({
        title: 'a',
        priority: 'High',
        status: 'Deploying',
        statusRank: 0,
        progress: 90,
      }),
      card({ title: 'x', assigneeIds: ['n'] }),
    ];
    const blocks = summaryBlocks(mine, context(), 'k')!;
    expect(tables(blocks)).toEqual([
      [
        ['Task', 'Priority', 'Status', 'Progress', 'Due'],
        ['a', 'High', 'Deploying', '90%', '–'],
        ['b', 'High', 'Deploying', '10%', '–'],
        ['c', 'High', 'Todo', '–', '–'],
        ['d', 'Low', 'Todo', '–', 'Sun 10 Jan'],
        ['e', '–', 'Todo', '–', '–'],
      ],
    ]);
    expect(summaryBlocks(mine, context(), 'nobody')).toBeNull();
  });
});

describe('the evening in the channel', () => {
  it('lists what was completed today', () => {
    const blocks = summaryBlocks(
      [
        card({
          title: 'Fix',
          priority: 'High',
          status: 'Done',
          done: true,
          closedAt: NOW - 1000,
          closedAssigneeIds: ['n', 'k'],
          closedFrom: 'Verifying the Fix',
        }),
        card({
          title: 'Gone',
          done: true,
          deleted: true,
          closedAt: NOW - 2000,
          closedAssigneeIds: [],
        }),
        card({ title: 'Before', done: true, closedAt: NOW - 86_400_000 }),
      ],
      context({ kind: 'evening' })
    )!;
    expect(tables(blocks)).toEqual([
      [
        ['Task', 'Done by', 'Priority', 'Previous status'],
        ['Fix', 'Robin, Alex', 'High', 'Verifying the Fix'],
        ['Gone (deleted)', '–', '–', '–'],
      ],
    ]);
    const text = summaryMessage(
      [
        card({
          title: 'Fix',
          priority: 'High',
          done: true,
          closedAt: NOW,
          closedAssigneeIds: ['n'],
          closedFrom: 'Todo',
        }),
      ],
      context({ kind: 'evening' })
    );
    expect(text).toMatch(/Fix>: by Robin, High, before: Todo/);
  });
});

describe('blocks', () => {
  it('link to the card and hold titles as plain text', () => {
    const title = '<!channel> *b* <https://evil.test|x> :boom: &\n<@U1>';
    const blocks = summaryBlocks(
      [card({ cardId: 'c&1', title, priority: 'High', status: '<!here>' })],
      context()
    )!;
    const [, row] = blocks.find(({ type }) => type === 'table')!.rows as any[];
    expect(row[0]).toEqual({
      type: 'rich_text',
      elements: [
        {
          type: 'rich_text_section',
          elements: [
            {
              type: 'link',
              url: 'https://a.test/workspace/w/d?blockIds=c%261',
              text: '<!channel> *b* <https://evil.test|x> :boom: & <@U1>',
            },
          ],
        },
      ],
    });
    expect(row[1]).toEqual({ type: 'raw_text', text: '<!here>' });
    // Nothing from the board may stand where Slack reads markup.
    const read = JSON.stringify(blocks.filter(({ type }) => type !== 'table'));
    expect(read).not.toMatch(/<!|<@|evil/);
  });

  it.each([1, 99, 100, 150, 3000])(
    'stay within the limits with %i tasks',
    count => {
      const many = Array.from({ length: count }, (_, i) =>
        card({
          title: `${i} ${'long title '.repeat(40)}`,
          priority: 'High',
          assigneeIds: [`p${i % 70}`, 'k'],
        })
      );
      for (const [reader, kind] of [
        [undefined, 'morning'],
        ['k', 'morning'],
        [undefined, 'evening'],
        ['k', 'evening'],
      ] as const) {
        const cards =
          kind === 'evening'
            ? many.map(c => ({
                ...c,
                done: true,
                closedAt: NOW,
                closedAssigneeIds: ['k'],
              }))
            : many;
        const blocks = summaryBlocks(cards, context({ kind }), reader)!;
        expect(problemWithBlocks(blocks)).toBeUndefined();
        const shown = tables(blocks).reduce(
          (sum, rows) => sum + rows.length - 1,
          0
        );
        expect(shown).toBeGreaterThan(0);
        if (count > 100) expect(JSON.stringify(blocks)).toMatch(/more/);
      }
    }
  );
});

it('names as many people as fit and counts the rest', () => {
  const many = Array.from({ length: 60 }, (_, i) =>
    card({ title: `t${i}`, priority: 'High', assigneeIds: [`p${i}`] })
  );
  const blocks = summaryBlocks(
    [...many, card({ title: 'x', priority: 'Low' })],
    context({ publicUrl: 'https://a.t' })
  )!;
  expect(problemWithBlocks(blocks)).toBeUndefined();
  const shown = tables(blocks).length;
  expect(shown).toBeGreaterThan(20);
  expect(JSON.stringify(blocks)).toContain(`and ${60 - shown} more lines`);
});

describe('days off', () => {
  const schedule = {
    timezone: 'Asia/Kolkata',
    morningTime: '09:00',
    eveningTime: '23:30',
    morningEnabled: true,
    eveningEnabled: true,
    changedAt: 0,
  };

  it('are none by default and follow the local day of the summary', () => {
    // Sunday, 10 January 2027.
    expect(dueSummaries({ ...schedule, daysOff: [] }, NOW)).toHaveLength(1);
    expect(dueSummaries({ ...schedule, daysOff: [7] }, NOW)).toEqual([]);
    expect(dueSummaries({ ...schedule, daysOff: [6, 1] }, NOW)).toHaveLength(1);
    // The one for Sunday evening, sent on Monday.
    const monday = Date.parse('2027-01-11T00:10:00+05:30');
    expect(dueSummaries({ ...schedule, daysOff: [1] }, monday)).toHaveLength(1);
    expect(dueSummaries({ ...schedule, daysOff: [7] }, monday)).toEqual([]);
  });
});
