import { DateTime } from 'luxon';
import * as Y from 'yjs';

import { nameId } from '../assignees/names.js';
import { pickedScreens, screensText } from '../screens/value.js';
import {
  isAssignmentName,
  isDueName,
  isPriorityName,
  isProgressName,
  isStatusName,
} from './columns.js';
import type { EnteredAt } from './entered-at.js';

export interface Option {
  id: string;
  name: string;
}

export interface Column {
  id: string;
  name: string;
  type: string;
  options: Option[];
}

/** Field name and screen names, for messages. */
export interface ScreenNames {
  field: string;
  names: string[];
}

export interface Card {
  id: string;
  boardId: string;
  title: string;
  /** Docs the title links to. Their names are not in `title`. */
  linkedDocIds: string[];
  status: string | null;
  /** When the card entered its status column, if the editor recorded it. */
  statusSince: number | null;
  /** Member ids, or `name:<text>` from a list of names. */
  assigneeIds: string[];
  priority: string | null;
  /** Percent. `null` when the board has no such column. */
  progress: number | null;
  due: number | null;
  createdAt: number | null;
  /** Who made it, if the editor recorded it. */
  createdBy: string | null;
  /** Values as they are stored, by column. Text and files are left out. */
  cells: Record<string, unknown>;
  /** The screens picked for it, if any. */
  screens?: ScreenNames;
  /** Every other property with a value, as text. */
  fields: Record<string, string>;
}

export interface Board {
  id: string;
  title: string;
  columns: Column[];
  statusColumn: Column;
  assigneeColumn?: Column;
  dueColumn?: Column;
  priorityColumn?: Column;
  progressColumn?: Column;
  /** The names to choose from, when assignees are not members. */
  assigneeNames: string[];
  cards: Card[];
}

const MAX_TITLE = 500;
const MAX_FIELD = 200;
const LINK_TEXT = 'Linked page';

type YBlock = Y.Map<unknown>;

export const blocksOf = (doc: Y.Doc) => doc.getMap<YBlock>('blocks');

const text = (value: unknown) =>
  value instanceof Y.Text || typeof value === 'string' ? value.toString() : '';

const list = (value: unknown): unknown[] =>
  value instanceof Y.Array
    ? value.toArray()
    : Array.isArray(value)
      ? value
      : [];

const strings = (value: unknown) =>
  list(value).filter((v): v is string => typeof v === 'string' && v !== '');

const plain = (value: unknown): any =>
  value instanceof Y.AbstractType ? value.toJSON() : value;

export const childrenOf = (block: YBlock) => strings(block.get('sys:children'));

const oneLine = (value: string, max: number) => {
  const line = value.replace(/[\s\p{Cc}]+/gu, ' ').trim();
  return line.length > max ? `${line.slice(0, max)}…` : line;
};

/** Text of a title. A link to a doc is one character with an attribute. */
export function readTitle(value: unknown) {
  if (!(value instanceof Y.Text))
    return { title: oneLine(text(value), MAX_TITLE), linkedDocIds: [] };
  const linkedDocIds: string[] = [];
  let title = '';
  for (const part of value.toDelta() as {
    insert?: unknown;
    attributes?: { reference?: { pageId?: unknown } };
  }[]) {
    if (typeof part.insert !== 'string') continue;
    const pageId = part.attributes?.reference?.pageId;
    if (typeof pageId === 'string') {
      linkedDocIds.push(pageId);
      title += ` ${LINK_TEXT} `;
    } else {
      title += part.insert;
    }
  }
  return { title: oneLine(title, MAX_TITLE), linkedDocIds };
}

/** Puts names in place of links, for the docs whose name may be shown. */
export const withLinkNames = (
  card: Card,
  nameOf: (id: string) => string | undefined
) =>
  card.linkedDocIds.reduce(
    // `$` has a meaning in a replacement string, so pass a function.
    (title, id) => title.replace(LINK_TEXT, () => nameOf(id) || 'Linked doc'),
    card.title
  );

const readColumns = (block: YBlock): Column[] =>
  list(plain(block.get('prop:columns'))).flatMap(raw => {
    const column = raw as any;
    if (typeof column?.id !== 'string' || typeof column.type !== 'string') {
      return [];
    }
    const options = list(column.data?.options).flatMap((option: any) =>
      typeof option?.id === 'string'
        ? [{ id: option.id, name: oneLine(String(option.value ?? ''), 100) }]
        : []
    );
    return [
      {
        id: column.id,
        type: column.type,
        name: oneLine(String(column.name ?? ''), 100),
        options,
      },
    ];
  });

/** A database is a task board when one of its columns can be the status. */
function findStatusColumn(block: YBlock, columns: Column[]) {
  const selects = columns.filter(column => column.type === 'select');
  const named = selects.find(({ name }) => isStatusName(name));
  if (named) return named;
  for (const view of list(plain(block.get('prop:views')))) {
    const { mode, groupBy } = (view ?? {}) as any;
    const column = selects.find(({ id }) => id === groupBy?.columnId);
    if (mode === 'kanban' && column) return column;
  }
  return undefined;
}

/** A Member column always wins. Without one, a list of names can stand in. */
const findAssigneeColumn = (columns: Column[], status: Column) => {
  const members = columns.filter(({ type }) => type === 'member');
  return (
    members.find(({ name }) => /assign|owner|responsible/i.test(name)) ??
    members[0] ??
    columns.find(
      column =>
        column !== status &&
        ['select', 'multi-select'].includes(column.type) &&
        isAssignmentName(column.name)
    )
  );
};

const findDueColumn = (columns: Column[]) => {
  const dates = columns.filter(({ type }) => type === 'date');
  return (
    dates.find(({ name }) => isDueName(name)) ??
    (dates.length === 1 && /^date$/i.test(dates[0]!.name)
      ? dates[0]
      : undefined)
  );
};

const findProgressColumn = (columns: Column[]) => {
  const bars = columns.filter(({ type }) => type === 'progress');
  return (
    bars.find(({ name }) => isProgressName(name)) ??
    bars[0] ??
    columns.find(({ type, name }) => type === 'number' && isProgressName(name))
  );
};

/** Whether assignees are names from a list instead of members. */
export const namesAssignees = ({ assigneeColumn }: Board) =>
  assigneeColumn !== undefined && assigneeColumn.type !== 'member';

const percent = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value)
    ? Math.round(Math.min(100, Math.max(0, value)))
    : 0;

const time = (value: unknown) =>
  // Limits of a JavaScript date and of a year with four digits.
  typeof value === 'number' && value > 0 && value < 253402300800000
    ? value
    : null;

function fieldText(column: Column, value: unknown, zone: string): string {
  const optionName = (id: unknown) =>
    column.options.find(option => option.id === id)?.name ?? '';
  switch (column.type) {
    case 'select':
      return optionName(value);
    case 'multi-select':
      return strings(value).map(optionName).filter(Boolean).join(', ');
    case 'member':
      return strings(value).join(', ');
    case 'checkbox':
      return value === true ? 'Yes' : '';
    case 'date': {
      const at = time(value);
      return at === null ? '' : DateTime.fromMillis(at, { zone }).toISODate()!;
    }
    case 'progress':
      return percent(value) ? `${percent(value)}%` : '';
    case 'number':
      return typeof value === 'number' ? String(value) : '';
    default: {
      const full = (
        column.type === 'screens' ? screensText(plain(value)) : text(value)
      ).trim();
      const short = oneLine(full, MAX_FIELD);
      // The length makes a change after the cut visible as a change.
      return full.length > MAX_FIELD
        ? `${short} (${full.length} characters)`
        : short;
    }
  }
}

const optionName = (column: Column | undefined, id: unknown) =>
  column?.options.find(option => option.id === id)?.name || null;

export function readBoards(doc: Y.Doc, zone: string): Board[] {
  const blocks = blocksOf(doc);
  const boards: Board[] = [];
  for (const [id, block] of blocks) {
    if (!(block instanceof Y.Map)) continue;
    if (block.get('sys:flavour') !== 'affine:database') continue;
    const columns = readColumns(block);
    const statusColumn = findStatusColumn(block, columns);
    if (!statusColumn) continue;
    const assigneeColumn = findAssigneeColumn(columns, statusColumn);
    const byName = assigneeColumn && assigneeColumn.type !== 'member';
    const board: Board = {
      id,
      title: oneLine(text(block.get('prop:title')), MAX_TITLE),
      columns,
      statusColumn,
      assigneeColumn,
      dueColumn: findDueColumn(columns),
      priorityColumn: columns.find(
        ({ type, name }) => type === 'select' && isPriorityName(name)
      ),
      progressColumn: findProgressColumn(columns),
      assigneeNames: byName
        ? assigneeColumn.options.map(({ name }) => name).filter(Boolean)
        : [],
      cards: [],
    };
    const assignees = (value: unknown) => {
      if (!byName) return [...new Set(strings(value))];
      const ids = typeof value === 'string' ? [value] : strings(value);
      const names = ids.map(id => optionName(assigneeColumn, id));
      return [...new Set(names.filter(name => name !== null).map(nameId))];
    };
    const allCells = block.get('prop:cells');
    for (const cardId of new Set(childrenOf(block))) {
      const row = blocks.get(cardId);
      if (!(row instanceof Y.Map)) continue;
      const rowCells =
        allCells instanceof Y.Map ? allCells.get(cardId) : undefined;
      const cell = (column?: Column) => {
        const found =
          column && rowCells instanceof Y.Map
            ? rowCells.get(column.id)
            : undefined;
        return found instanceof Y.Map ? found : undefined;
      };
      const statusCell = cell(statusColumn);
      const statusId = statusCell?.get('value');
      const status = optionName(statusColumn, statusId);
      const enteredAt = plain(statusCell?.get('enteredAt')) as
        | EnteredAt
        | undefined;
      const createdBy = row.get('prop:meta:createdBy');
      const cells: Record<string, unknown> = {};
      const fields: [string, string][] = [];
      let screens: ScreenNames | undefined;
      for (const column of columns) {
        const stored = cell(column)?.get('value');
        if (
          stored !== undefined &&
          !(stored instanceof Y.Text) &&
          !['rich-text', 'attachment', 'title', 'screens'].includes(column.type)
        ) {
          cells[column.id] = plain(stored);
        }
        if (
          column === statusColumn ||
          column === board.assigneeColumn ||
          column === board.dueColumn ||
          column.type === 'created-time'
        ) {
          continue;
        }
        if (column.type === 'screens' && !screens) {
          const names = pickedScreens(plain(stored)).map(s => s.title);
          if (names.length) screens = { field: column.name, names };
        }
        const value = fieldText(column, stored, zone);
        if (value && column.name) fields.push([column.name, value]);
      }
      board.cards.push({
        id: cardId,
        boardId: id,
        ...readTitle(row.get('prop:text')),
        status,
        statusSince:
          status === null ? null : time(enteredAt?.[String(statusId)]),
        assigneeIds: assignees(cell(assigneeColumn)?.get('value')),
        priority: optionName(
          board.priorityColumn,
          cell(board.priorityColumn)?.get('value')
        ),
        progress: board.progressColumn
          ? percent(cell(board.progressColumn)?.get('value'))
          : null,
        due: time(cell(board.dueColumn)?.get('value')),
        createdAt: time(row.get('prop:meta:createdAt')),
        createdBy:
          typeof createdBy === 'string' && createdBy ? createdBy : null,
        cells,
        ...(screens && { screens }),
        fields: Object.fromEntries(fields),
      });
    }
    boards.push(board);
  }
  return boards;
}

export function decodeDoc(update: Uint8Array) {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, update);
  return doc;
}
