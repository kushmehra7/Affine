import * as Y from 'yjs';

import { nextEnteredAt } from './entered-at.js';
import { blocksOf, childrenOf } from './read.js';

/** Filters of a list of names, and the same for members. */
const FILTERS: Record<string, string> = {
  isOneOf: 'includesOneOfUsers',
  isNotOneOf: 'includesNoneOfUsers',
  containsOneOf: 'includesOneOfUsers',
  doesNotContainOneOf: 'includesNoneOfUsers',
};

/** A one-time clean-up of one board. Everything is optional. */
export interface TidyPlan {
  boardId: string;
  /** A list of names that becomes a field with real members. */
  members?: { field: string };
  /** Options of a select field. Cards by id get the option with this name. */
  options?: {
    field: string;
    add?: string[];
    cards?: Record<string, string>;
    remove?: string[];
  };
  deleteCards?: string[];
  /** Adds the field for pictures of screens, if the board has none. */
  screensField?: boolean;
}

type Map_ = Y.Map<any>;
type List = Y.Array<any>;

const same = (a: unknown, b: string) =>
  String(a).trim().toLowerCase() === b.trim().toLowerCase();
const text = (value: unknown) => String(value ?? '');

/**
 * Changes `doc` and says what it did. Throws before the first change when
 * something does not fit, so that a board is never half done.
 */
export function tidyBoard(
  doc: Y.Doc,
  plan: TidyPlan,
  memberOf: (name: string) => string | null,
  newId: () => string,
  now = Date.now()
): string[] {
  const blocks = blocksOf(doc);
  const board = blocks.get(plan.boardId) as Map_ | undefined;
  if (board?.get('sys:flavour') !== 'affine:database')
    throw new Error('There is no such board in this doc.');
  const columns = board.get('prop:columns') as List;
  const cells = board.get('prop:cells') as Map_;
  const views = board.get('prop:views') as List;
  const cards = childrenOf(board);
  const titleOf = (id: string) =>
    text(blocks.get(id)?.get('prop:text')).slice(0, 80) || id;
  const field = (name: string, types: string[]) => {
    const found = (columns.toArray() as Map_[]).filter(
      column =>
        same(column.get('name'), name) && types.includes(column.get('type'))
    );
    if (found.length !== 1)
      throw new Error(
        `The board needs exactly one field "${name}" (${types}).`
      );
    return found[0]!;
  };
  const optionsOf = (column: Map_) => column.get('data').get('options') as List;
  const cellOf = (card: string, column: Map_) =>
    (cells.get(card) as Map_ | undefined)?.get(column.get('id')) as
      | Map_
      | undefined;
  const put = (card: string, column: Map_, value: unknown) => {
    const old = cellOf(card, column)?.toJSON();
    const cell = new Y.Map<unknown>();
    cell.set('columnId', column.get('id'));
    cell.set('value', Array.isArray(value) ? Y.Array.from(value) : value);
    const enteredAt = nextEnteredAt(old, value, now);
    if (enteredAt) cell.set('enteredAt', new Y.Map(Object.entries(enteredAt)));
    if (!(cells.get(card) instanceof Y.Map)) cells.set(card, new Y.Map());
    (cells.get(card) as Map_).set(column.get('id'), cell);
  };

  const report: string[] = [];
  const steps: (() => void)[] = [];
  const gone = new Set(plan.deleteCards ?? []);
  for (const id of gone) {
    if (!cards.includes(id)) throw new Error(`There is no card ${id}.`);
    report.push(`delete card: ${titleOf(id)}`);
    steps.push(() => {
      const children = board.get('sys:children') as Y.Array<string>;
      children.delete(children.toArray().indexOf(id), 1);
      const drop = (block: string) => {
        const found = blocks.get(block);
        if (!found) return;
        childrenOf(found).forEach(drop);
        blocks.delete(block);
      };
      drop(id);
      cells.delete(id);
    });
  }

  if (plan.options) {
    const {
      field: name,
      add = [],
      cards: moves = {},
      remove = [],
    } = plan.options;
    const column = field(name, ['select']);
    const options = optionsOf(column);
    const ids = new Map<string, string>(
      (options.toArray() as Map_[]).map(option => [
        text(option.get('value')).trim().toLowerCase(),
        option.get('id'),
      ])
    );
    const key = (value: string) => value.trim().toLowerCase();
    for (const value of add) {
      if (ids.has(key(value))) continue;
      const id = newId();
      ids.set(key(value), id);
      report.push(`${name}: new option ${value}`);
      steps.push(() => {
        const option = new Y.Map<unknown>();
        option.set('id', id);
        option.set('value', value);
        option.set('color', (options.get(0) as Map_ | undefined)?.get('color'));
        options.push([option]);
      });
    }
    for (const [card, value] of Object.entries(moves)) {
      const id = ids.get(key(value));
      if (!id) throw new Error(`${name} has no option "${value}".`);
      if (!cards.includes(card)) throw new Error(`There is no card ${card}.`);
      if (gone.has(card)) continue;
      if (cellOf(card, column)?.get('value') === id) continue;
      report.push(`${name} of "${titleOf(card)}": ${value}`);
      steps.push(() => put(card, column, id));
    }
    for (const value of remove) {
      const id = ids.get(key(value));
      if (!id) continue;
      const users = cards.filter(card => {
        const wanted = moves[card];
        const after = wanted
          ? ids.get(key(wanted))
          : cellOf(card, column)?.get('value');
        return !gone.has(card) && after === id;
      });
      if (users.length) {
        throw new Error(
          `"${value}" is still used by: ${users.map(titleOf).join('; ')}`
        );
      }
      report.push(`${name}: option ${value} removed`);
      steps.push(() => {
        const at = (options.toArray() as Map_[]).findIndex(
          option => option.get('id') === id
        );
        options.delete(at, 1);
      });
    }
  }

  if (plan.members) {
    const { field: name } = plan.members;
    const people = (columns.toArray() as Map_[]).some(
      column =>
        same(column.get('name'), name) && column.get('type') === 'member'
    );
    // Running the same plan twice is fine.
    if (!people) {
      const column = field(name, ['select', 'multi-select']);
      const columnId: string = column.get('id');
      const byOption = new Map<string, { name: string; userId: string | null }>(
        (optionsOf(column).toArray() as Map_[]).map(option => {
          const value = text(option.get('value'));
          return [option.get('id'), { name: value, userId: memberOf(value) }];
        })
      );
      const values = new Map<string, string[]>();
      const unknown = new Set<string>();
      for (const card of cards) {
        if (gone.has(card)) continue;
        const raw = cellOf(card, column)?.get('value');
        const ids: string[] = (
          raw instanceof Y.Array ? raw.toArray() : [raw]
        ).filter((id: unknown) => typeof id === 'string' && byOption.has(id));
        for (const id of ids)
          if (!byOption.get(id)!.userId) unknown.add(byOption.get(id)!.name);
        values.set(card, [
          ...new Set(ids.flatMap(id => byOption.get(id)!.userId ?? [])),
        ]);
      }
      if (unknown.size)
        throw new Error(`Nobody is matched with: ${[...unknown].join(', ')}`);
      // A filter by these names becomes a filter by these people.
      const filters: { condition: Map_; ids: string[]; name: string }[] = [];
      const look = (group: Map_ | undefined, view: string) => {
        for (const condition of (group?.get('conditions')?.toArray() ??
          []) as Map_[]) {
          if (condition.get('type') === 'group') look(condition, view);
          else if (condition.get('left')?.get('name') === columnId) {
            const to = FILTERS[condition.get('function')];
            const options = condition.get('args')?.get(0)?.toJSON()?.value;
            const ids = (Array.isArray(options) ? options : []).map(
              (id: string) => byOption.get(id)?.userId
            );
            if (!to || ids.some((id: unknown) => !id))
              throw new Error(
                `The view "${view}" has a filter by ${name} that cannot be carried over. Remove it first.`
              );
            filters.push({ condition, ids: ids as string[], name: to });
          }
        }
      };
      for (const view of views.toArray() as Map_[])
        look(view.get('filter'), text(view.get('name')));
      const count = [...values.values()].filter(({ length }) => length).length;
      report.push(`${name}: ${count} cards now name real members`);
      steps.push(() => {
        column.set('type', 'member');
        column.set('data', new Y.Map());
        for (const [card, ids] of values) {
          if (ids.length) put(card, column, ids);
          else (cells.get(card) as Map_ | undefined)?.delete(columnId);
        }
        for (const { condition, ids, name } of filters) {
          condition.set('function', name);
          const literal = new Y.Map<unknown>();
          literal.set('type', 'literal');
          literal.set('value', Y.Array.from(ids));
          condition.set('args', Y.Array.from([literal]));
        }
        for (const view of views.toArray() as Map_[]) {
          const groupBy = view.get('groupBy') as Map_ | undefined;
          if (groupBy?.get('columnId') !== columnId) continue;
          groupBy.set('name', 'multi-member');
          for (const group of (view.get('groupProperties')?.toArray() ??
            []) as Map_[]) {
            const member = byOption.get(group.get('key'))?.userId;
            if (member) group.set('key', member);
          }
        }
      });
    }
  }

  if (
    plan.screensField &&
    !(columns.toArray() as Map_[]).some(c => c.get('type') === 'screens')
  ) {
    report.push('new field: Screens');
    steps.push(() => {
      const column = new Y.Map<unknown>();
      column.set('id', newId());
      column.set('type', 'screens');
      column.set('name', 'Screens');
      column.set('data', new Y.Map());
      columns.push([column]);
    });
  }

  doc.transact(() => steps.forEach(step => step()));
  return report;
}
