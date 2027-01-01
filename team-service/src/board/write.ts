import { randomBytes } from 'node:crypto';

import { DateTime } from 'luxon';
import * as Y from 'yjs';

import { isNameId, nameKey, textOfNameId } from '../assignees/names.js';
import { badRequest, notFound } from '../errors.js';
import { priorityRank } from './columns.js';
import { type EnteredAt, nextEnteredAt } from './entered-at.js';
import {
  blocksOf,
  type Board,
  type Column,
  namesAssignees,
  readBoards,
} from './read.js';

export interface CardChange {
  title?: string;
  /** Name of a status of the board. */
  status?: string;
  /**
   * Replaces all assignees: member ids, or `name:<text>` on a board that lists
   * people by name. A function can look at the board first.
   */
  assigneeIds?: string[] | ((board: Board) => string[]);
  /** YYYY-MM-DD in the workspace's time zone. `null` clears the date. */
  dueDate?: string | null;
  priority?: string | null;
}

/** Puts a stored value into a cell, or `null` to empty it. */
export function setValue(
  doc: Y.Doc,
  board: Board,
  cardId: string,
  column: Column,

  value: unknown
) {
  return record(doc, () => setCell(doc, board.id, cardId, column, value));
}

const newId = () => randomBytes(12).toString('base64url');

const same = (a: string, b: string) =>
  a.trim().toLowerCase() === b.trim().toLowerCase();

function boardBlock(doc: Y.Doc, boardId: string) {
  const block = blocksOf(doc).get(boardId);
  if (!block) throw notFound('This board does not exist any more.');
  return block;
}

function setCell(
  doc: Y.Doc,
  boardId: string,
  cardId: string,
  column: Column,
  value: unknown
) {
  const block = boardBlock(doc, boardId);
  let cells = block.get('prop:cells');
  if (!(cells instanceof Y.Map)) {
    cells = new Y.Map();
    block.set('prop:cells', cells);
  }
  let row = (cells as Y.Map<unknown>).get(cardId);
  if (!(row instanceof Y.Map)) {
    row = new Y.Map();
    (cells as Y.Map<unknown>).set(cardId, row);
  }
  const old = (row as Y.Map<unknown>).get(column.id);
  const oldCell =
    old instanceof Y.Map
      ? (old.toJSON() as { value?: unknown; enteredAt?: EnteredAt })
      : undefined;
  const cell = new Y.Map<unknown>();
  cell.set('columnId', column.id);
  cell.set('value', Array.isArray(value) ? Y.Array.from(value) : value);
  // Boards can be grouped by these types, so their cells carry the time.
  if (['select', 'multi-select', 'member'].includes(column.type)) {
    const enteredAt = nextEnteredAt(oldCell, value, Date.now());
    if (enteredAt) cell.set('enteredAt', new Y.Map(Object.entries(enteredAt)));
  }
  (row as Y.Map<unknown>).set(column.id, cell);
}

function optionId(column: Column, name: string) {
  const option = column.options.find(candidate => same(candidate.name, name));
  if (!option) {
    const names = column.options.map(({ name }) => name).join(', ');
    throw badRequest(`${column.name} must be one of: ${names}`);
  }
  return option.id;
}

/** "Medium" also finds "Mid", when only one option has that meaning. */
function priorityOption(column: Column, name: string) {
  const alike = column.options.filter(
    option =>
      priorityRank(option.name) < 5 &&
      priorityRank(option.name) === priorityRank(name)
  );
  const exact = column.options.some(option => same(option.name, name));
  return !exact && alike.length === 1 ? alike[0]!.id : optionId(column, name);
}

/** Only names that are on the list. The list itself is never changed. */
function nameOptions(column: Column, ids: string[]) {
  const options = ids.map(id => {
    const found = isNameId(id)
      ? column.options.find(
          ({ name }) => nameKey(name) === nameKey(textOfNameId(id))
        )
      : undefined;
    if (!found) {
      const names = column.options.map(({ name }) => name).join(', ');
      throw badRequest(`${column.name} must be one of: ${names}`);
    }
    return found.id;
  });
  if (column.type === 'multi-select') return options;
  if (options.length > 1) {
    throw badRequest(`${column.name} can hold only one person on this board.`);
  }
  return options[0] ?? null;
}

function dueTime(date: string, zone: string) {
  const at = DateTime.fromISO(date, { zone });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !at.isValid) {
    throw badRequest('dueDate must be a date like 2027-01-31.');
  }
  return at.startOf('day').toMillis();
}

function applyChange(
  doc: Y.Doc,
  board: Board,
  cardId: string,
  change: CardChange,
  zone: string
) {
  if (change.title !== undefined) {
    const title = blocksOf(doc).get(cardId)?.get('prop:text');
    if (!(title instanceof Y.Text)) throw notFound('This task does not exist.');
    const linked = title
      .toDelta()
      .some((part: any) => part.attributes?.reference);
    if (linked) {
      throw badRequest(
        'The title of this task is a link to a doc. Rename the doc instead.'
      );
    }
    if (title.toString() !== change.title) {
      title.delete(0, title.length);
      title.insert(0, change.title);
    }
  }
  if (change.status !== undefined) {
    const id = optionId(board.statusColumn, change.status);
    setCell(doc, board.id, cardId, board.statusColumn, id);
  }
  if (change.assigneeIds !== undefined) {
    if (!board.assigneeColumn) {
      throw badRequest('This board has no people column for assignees.');
    }
    const { assigneeIds: wanted } = change;
    const ids = [
      ...new Set(typeof wanted === 'function' ? wanted(board) : wanted),
    ];
    const value = namesAssignees(board)
      ? nameOptions(board.assigneeColumn, ids)
      : ids;
    setCell(doc, board.id, cardId, board.assigneeColumn, value);
  }
  if (change.dueDate !== undefined) {
    if (!board.dueColumn)
      throw badRequest('This board has no due date column.');
    const value =
      change.dueDate === null ? null : dueTime(change.dueDate, zone);
    setCell(doc, board.id, cardId, board.dueColumn, value);
  }
  if (change.priority !== undefined) {
    const column = board.priorityColumn;
    if (!column) throw badRequest('This board has no Priority column.');
    const value =
      change.priority === null ? null : priorityOption(column, change.priority);
    setCell(doc, board.id, cardId, column, value);
  }
}

/** Runs all changes in one transaction and returns them as one update. */
function record(doc: Y.Doc, run: () => void): Uint8Array {
  const before = Y.encodeStateVector(doc);
  doc.transact(run);
  return Y.encodeStateAsUpdate(doc, before);
}

export function findCard(doc: Y.Doc, cardId: string, zone: string) {
  for (const board of readBoards(doc, zone)) {
    const card = board.cards.find(({ id }) => id === cardId);
    if (card) return { board, card };
  }
  throw notFound('This task does not exist on a board in this doc.');
}

export function updateCard(
  doc: Y.Doc,
  cardId: string,
  change: CardChange,
  zone: string
) {
  const { board } = findCard(doc, cardId, zone);
  return record(doc, () => applyChange(doc, board, cardId, change, zone));
}

export function addCard(
  doc: Y.Doc,
  input: CardChange & { title: string; boardId?: string },
  zone: string,
  creatorId?: string
) {
  const boards = readBoards(doc, zone);
  const board = input.boardId
    ? boards.find(({ id }) => id === input.boardId)
    : boards[0];
  if (!board) throw notFound('There is no such task board in this doc.');
  if (!input.boardId && boards.length > 1) {
    throw badRequest(
      `This doc has several boards. Pass boardId: ${boards
        .map(({ id, title }) => `${id} (${title || 'Untitled'})`)
        .join(', ')}`
    );
  }
  const first = board.statusColumn.options[0]?.name;
  const { title, boardId: _, ...change } = input;
  const cardId = newId();
  const update = record(doc, () => {
    const row = new Y.Map<unknown>();
    row.set('sys:id', cardId);
    row.set('sys:flavour', 'affine:paragraph');
    row.set('sys:version', 1);
    row.set('sys:children', new Y.Array());
    row.set('prop:type', 'text');
    row.set('prop:text', new Y.Text(title));
    row.set('prop:collapsed', false);
    // The editor does the same. Protected fields depend on the creator.
    row.set('prop:meta:createdAt', Date.now());
    if (creatorId) row.set('prop:meta:createdBy', creatorId);
    blocksOf(doc).set(cardId, row);
    const children = boardBlock(doc, board.id).get(
      'sys:children'
    ) as Y.Array<string>;
    children.push([cardId]);
    applyChange(doc, board, cardId, { status: first, ...change }, zone);
  });
  return { cardId, update };
}

/** Appends a line to the Notes column. Existing notes are never changed. */
export function addNote(
  doc: Y.Doc,
  cardId: string,
  note: string,
  zone: string
) {
  const { board } = findCard(doc, cardId, zone);
  const texts = board.columns.filter(({ type }) => type === 'rich-text');
  const column =
    texts.find(({ name }) => /^notes?$/i.test(name)) ??
    texts.find(({ name }) => /note|comment|description/i.test(name));
  if (!column) {
    throw badRequest(
      'This board has no Notes column. Add a text column named "Notes" to it.'
    );
  }
  return record(doc, () => {
    const cells = boardBlock(doc, board.id).get('prop:cells');
    const row = cells instanceof Y.Map ? cells.get(cardId) : undefined;
    const cell = row instanceof Y.Map ? row.get(column.id) : undefined;
    const value = cell instanceof Y.Map ? cell.get('value') : undefined;
    if (value instanceof Y.Text) {
      value.insert(value.length, value.length ? `\n${note}` : note);
      return;
    }
    const old = typeof value === 'string' && value ? `${value}\n` : '';
    setCell(doc, board.id, cardId, column, new Y.Text(old + note));
  });
}
