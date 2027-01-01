import {
  type ActionLine,
  changesTitle,
  heading,
  staleNote,
  type SummaryCard,
  type SummaryContext,
  summaryCounts,
} from './messages.js';
import { perPerson, selectSummary } from './summary.js';
import { cardUrl, escapeSlack, formatDay, plainText } from './text.js';

/**
 * Slack takes 50 blocks, 100 rows in a table and 10,000 characters in all
 * tables of a message. It does not say whether addresses count, so they do.
 */
const MAX_BLOCKS = 50;
const MAX_ROWS = 100;
const MAX_CHARACTERS = 9_500;
const MAX_TITLE = 100;
const NOTHING = '–';

export type Block = Record<string, any>;
type Cell = Record<string, unknown>;

interface Column {
  name: string;
  align?: 'right';
  cell: (card: SummaryCard) => { cell: Cell; size: number };
}

const text = (value: string | null) => {
  const plain = plainText(value ?? '', 60) || NOTHING;
  return { cell: { type: 'raw_text', text: plain }, size: plain.length };
};

const section = (value: string): Block => ({
  type: 'section',
  text: { type: 'mrkdwn', text: value },
});

const plural = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

const button = (
  label: string,
  action: string,
  value: string,
  more: object = {}
): Block => ({
  type: 'button',
  text: { type: 'plain_text', text: label },
  action_id: action,
  value,
  ...more,
});

// Names of what a press means, see `actions.ts`.
export const ACTIONS = {
  done: 'task_done',
  doneFromList: 'task_done_list',
  approve: 'request_approve',
  reject: 'request_reject',
} as const;

const CONFIRM_DONE = {
  confirm: {
    title: { type: 'plain_text', text: 'Mark it done?' },
    text: {
      type: 'plain_text',
      text: 'The task moves to the done column for everybody.',
    },
    confirm: { type: 'plain_text', text: 'Mark done' },
    deny: { type: 'plain_text', text: 'Cancel' },
  },
};

const cardValue = ({ docId, cardId }: { docId: string; cardId: string }) =>
  `${docId}/${cardId}`;
/** The blocks of one message need different ids. */
const blockId = (workspaceId: string, index: number) =>
  `${workspaceId}/${index}`;

/** A personal message with buttons, or nothing when there is nothing to press. */
export function changeBlocks(
  lines: ActionLine[],
  workspaceId: string,
  reader: string,
  canMarkDone: (card: NonNullable<ActionLine['card']>) => boolean
): Block[] | undefined {
  const blocks = [section(changesTitle(reader))];
  let hasButton = false;
  for (const [index, { text, card, requestId }] of lines.entries()) {
    if (blocks.length + 3 > MAX_BLOCKS) {
      blocks.push(section(`…and ${lines.length - index} more lines`));
      break;
    }
    const line: Block = {
      ...section(text.slice(0, 2900)),
      block_id: blockId(workspaceId, blocks.length),
    };
    blocks.push(line);
    if (card && canMarkDone(card)) {
      hasButton = true;
      line.accessory = button(
        'Mark done',
        ACTIONS.done,
        cardValue(card),
        CONFIRM_DONE
      );
    }
    if (requestId) {
      hasButton = true;
      blocks.push({
        type: 'actions',
        block_id: blockId(workspaceId, blocks.length),
        elements: [
          button('Approve', ACTIONS.approve, requestId, { style: 'primary' }),
          button('Reject', ACTIONS.reject, requestId, { style: 'danger' }),
        ],
      });
    }
  }
  return hasButton ? blocks : undefined;
}

/** A list to choose a finished task from: tables cannot hold buttons. */
function doneList(
  cards: SummaryCard[],
  workspaceId: string
): Block | undefined {
  const options = cards
    .map(card => ({
      text: {
        type: 'plain_text',
        text: plainText(card.title, 70) || 'Untitled task',
      },
      value: cardValue(card),
    }))
    .filter(({ value }) => value.length <= 150)
    .slice(0, 100);
  return options.length
    ? {
        type: 'actions',
        block_id: blockId(workspaceId, 0),
        elements: [
          {
            type: 'static_select',
            action_id: ACTIONS.doneFromList,
            placeholder: { type: 'plain_text', text: 'Mark a task done' },
            options,
            ...CONFIRM_DONE,
          },
        ],
      }
    : undefined;
}

/** The summary as tables. `null` when there is nothing to tell. */
export function summaryBlocks(
  cards: SummaryCard[],
  context: SummaryContext,
  reader?: string,
  canMarkDone: (card: SummaryCard) => boolean = () => false
): Block[] | null {
  const summary = selectSummary(cards, context, reader);
  if (!summary) return null;
  const { zone, workspaceId, publicUrl, nameOf } = context;

  // Titles are plain text here: Slack reads no markup inside a cell.
  const task: Column = {
    name: 'Task',
    cell: card => {
      const title = plainText(card.title, MAX_TITLE) || 'Untitled task';
      if (card.deleted) return text(`${title} (deleted)`);
      const url = cardUrl(publicUrl, { workspaceId, ...card });
      const link = { type: 'link', url, text: title };
      return {
        cell: {
          type: 'rich_text',
          elements: [{ type: 'rich_text_section', elements: [link] }],
        },
        size: title.length + url.length,
      };
    },
  };
  const priority: Column = { name: 'Priority', cell: c => text(c.priority) };
  const status: Column = { name: 'Status', cell: c => text(c.status) };
  const progress: Column = {
    name: 'Progress',
    align: 'right',
    cell: c => text(c.progress === null ? null : `${c.progress}%`),
  };
  const due: Column = {
    name: 'Due',
    cell: c => text(c.due === null ? null : formatDay(c.due, zone)),
  };
  const before: Column = {
    name: 'Previous status',
    cell: c => text(c.closedFrom),
  };
  const by: Column = {
    name: 'Done by',
    cell: c => text(c.closedAssigneeIds.map(nameOf).join(', ')),
  };

  const blocks: Block[] = [
    {
      type: 'header',
      text: {
        type: 'plain_text',
        text: heading(context, reader),
        emoji: false,
      },
    },
    {
      type: 'context',
      elements: [
        {
          type: 'mrkdwn',
          text: [summaryCounts(summary, context, reader), staleNote(context)]
            .filter(Boolean)
            .join('\n'),
        },
      ],
    },
  ];
  let characters = 0;
  let left = 0;
  /** Adds a title and as many rows as still fit. */
  const addTable = (title: string, columns: Column[], list: SummaryCard[]) => {
    if (!list.length) return;
    // Two blocks for this table and two for what comes after all tables.
    if (blocks.length + 4 > MAX_BLOCKS) {
      left += list.length;
      return;
    }
    let size = columns.reduce((sum, { name }) => sum + name.length, 0);
    const rows: Cell[][] = [
      columns.map(({ name }) => ({ type: 'raw_text', text: name })),
    ];
    for (const card of list) {
      const cells = columns.map(({ cell }) => cell(card));
      const more = cells.reduce((sum, cell) => sum + cell.size, 0);
      if (
        rows.length >= MAX_ROWS ||
        characters + size + more > MAX_CHARACTERS
      ) {
        break;
      }
      size += more;
      rows.push(cells.map(({ cell }) => cell));
    }
    left += list.length - (rows.length - 1);
    if (rows.length === 1) return;
    characters += size;
    blocks.push(section(title), {
      type: 'table',
      rows,
      column_settings: columns.map(({ align }, index) => ({
        is_wrapped: index === 0,
        ...(align && { align }),
      })),
    });
  };

  const { open, shown, highOnly, closed } = summary;
  if (context.kind === 'evening') {
    const columns = reader
      ? [task, priority, before]
      : [task, by, priority, before];
    addTable('*Completed today*', columns, closed);
    if (!closed.length) blocks.push(section('Nothing was completed today.'));
  }
  if (reader) {
    const columns = [task, priority, status, progress, due];
    addTable('*Your open tasks*', columns, open);
    const list = doneList(open.filter(canMarkDone), workspaceId);
    if (list) blocks.push(list);
  } else if (context.kind === 'morning') {
    const columns = highOnly
      ? [task, status, progress]
      : [task, priority, status, progress];
    for (const [id, list] of perPerson(shown)) {
      const name = id === null ? 'Unassigned' : nameOf(id);
      const title = `*${escapeSlack(name, 60)}* · ${plural(list.length, 'task', 'tasks')}`;
      addTable(title, columns, list);
    }
    if (highOnly && !shown.length) {
      blocks.push(section('No open High priority tasks.'));
    }
    const others = open.length - shown.length;
    if (others) {
      const people = perPerson(open.filter(card => !shown.includes(card)))
        .slice(0, 40)
        .map(
          ([id, list]) =>
            `${id === null ? 'Unassigned' : escapeSlack(nameOf(id), 40)} ${list.length}`
        );
      const total = plural(others, 'other open task', 'other open tasks');
      blocks.push(section(`${total}: ${people.join(' · ')}`.slice(0, 2900)));
    }
  }
  if (left > 0) {
    blocks.push(section(`…and ${plural(left, 'more line', 'more lines')}.`));
  }
  return blocks;
}
