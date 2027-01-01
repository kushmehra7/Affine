import { createHmac } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { OnBehalf } from '../../src/cards/behalf.js';
import { isFromSlack, mayEdit, readPress } from '../../src/slack/actions.js';
import { changeBlocks, summaryBlocks } from '../../src/slack/blocks.js';
import { EditorLog } from '../../src/worker/editors.js';
import { problemWithBlocks } from '../helpers/fake-slack.js';

const SECRET = 'signing-secret-of-the-tests';
const NOW = 1_800_000_000_000;

describe('calls from Slack', () => {
  const headers = (body: string, time = NOW / 1000, secret = SECRET) => ({
    'x-slack-request-timestamp': String(time),
    'x-slack-signature': `v0=${createHmac('sha256', secret).update(`v0:${time}:${body}`).digest('hex')}`,
  });

  it('count only with a fresh signature for this very text', () => {
    expect(isFromSlack(SECRET, headers('a'), 'a', NOW)).toBe(true);
    expect(isFromSlack(SECRET, headers('a'), 'b', NOW)).toBe(false);
    expect(isFromSlack(SECRET, headers('a', 1, 'x'), 'a', NOW)).toBe(false);
    const old = NOW / 1000 - 301;
    expect(isFromSlack(SECRET, headers('a', old), 'a', NOW)).toBe(false);
    expect(isFromSlack(SECRET, {}, 'a', NOW)).toBe(false);
  });

  it('are ignored unless they come from our own buttons', () => {
    const call = (payload: object) =>
      readPress(
        new URLSearchParams({ payload: JSON.stringify(payload) }).toString()
      );
    const payload = {
      type: 'block_actions',
      user: { id: 'U1' },
      response_url: 'https://hooks.slack.com/x',
      actions: [{ block_id: 'ws/3', action_id: 'task_done', value: 'd/c' }],
    };
    expect(call(payload)).toMatchObject({ workspaceId: 'ws', value: 'd/c' });
    expect(
      call({
        ...payload,
        actions: [
          {
            block_id: 'ws/0',
            action_id: 'task_done_list',
            selected_option: { value: 'd/e' },
          },
        ],
      })
    ).toMatchObject({ value: 'd/e' });
    expect(call({ ...payload, type: 'view_submission' })).toBeUndefined();
    expect(
      call({ ...payload, actions: [{ action_id: 'other', value: 'x' }] })
    ).toBeUndefined();
    expect(readPress('nonsense')).toBeUndefined();
  });
});

it('a role of their own decides who may edit, before the one for all', () => {
  const access = (defaultRole: string, own?: string) =>
    ({
      defaultRole,
      grants: own ? [{ userId: 'u', role: own }] : [],
    }) as Parameters<typeof mayEdit>[0];
  const may = (role: string, ...args: Parameters<typeof access>) =>
    mayEdit(access(...args), { id: 'u', role } as Parameters<
      typeof mayEdit
    >[1]);
  expect(may('Collaborator', 'Editor')).toBe(true);
  expect(may('Collaborator', 'Editor', 'Reader')).toBe(false);
  expect(may('Collaborator', 'Reader', 'Editor')).toBe(true);
  expect(may('Collaborator', 'None')).toBe(false);
  expect(may('External', 'Editor')).toBe(false);
  expect(may('Owner', 'None')).toBe(true);
});

describe('messages with buttons', () => {
  const card = (id: number) => ({
    docId: 'd'.repeat(21),
    cardId: `c${id}`,
    status: 'To do',
  });

  it('stay within the limits of Slack', () => {
    const many = Array.from({ length: 80 }, (_, id) => ({
      text: 'x'.repeat(5000),
      card: card(id),
      requestId: 'r'.repeat(36),
    }));
    const blocks = changeBlocks(many, 'w'.repeat(36), 'u', () => true)!;
    expect(problemWithBlocks(blocks)).toBeUndefined();
    expect(JSON.stringify(blocks)).toContain('more lines');
  });

  it('are plain text when there is nothing to press', () => {
    const lines = [{ text: 'a', card: card(1) }];
    expect(changeBlocks(lines, 'w', 'u', () => false)).toBeUndefined();
  });

  it('offer open tasks of a summary in a list', () => {
    const open = (id: number) =>
      ({
        ...card(id),
        title: 'T'.repeat(200),
        assigneeIds: ['u'],
        closedAssigneeIds: [],
        due: null,
        priority: null,
        progress: null,
        done: false,
        closedAt: null,
        closedFrom: null,
        createdAt: null,
        deleted: false,
        fields: {},
      }) as any;
    const context = {
      workspaceId: 'w',
      publicUrl: 'https://a.test',
      zone: 'UTC',
      nameOf: (id: string) => id,
      kind: 'morning',
      now: NOW,
      dataAt: NOW,
      channelShows: 'all',
    } as const;
    const cards = Array.from({ length: 120 }, (_, id) => open(id));
    const blocks = summaryBlocks(cards, context, 'u', () => true)!;
    expect(problemWithBlocks(blocks)).toBeUndefined();
    const list = blocks.find(({ type }) => type === 'actions')!.elements[0];
    expect(list.options).toHaveLength(100);
    expect(
      summaryBlocks(cards, context, 'u')!.some(({ type }) => type === 'actions')
    ).toBe(false);
  });
});

it('a change the bot made for somebody counts as theirs', () => {
  const log = new EditorLog();
  const behalf = new OnBehalf();
  log.opened('d');
  log.settled('d', 1);
  log.add('d', 2, 'bot');
  log.add('d', 3, 'bot');
  behalf.note('d', 3, 'asha');
  expect(
    log.until('d', 3, (editor, at) => behalf.who('d', at) ?? editor)
  ).toEqual(['bot', 'asha']);
});
