import { describe, expect, it } from 'vitest';

import {
  advance,
  type CardEvent,
  changeTime,
  isDone,
  type Progress,
  replay,
  type Snapshot,
} from '../../src/tracker/rules.js';
import { readersOf } from '../../src/tracker/store.js';

const DONE = ['Done', 'Completed', 'Closed'];
const card = (
  status: string | null,
  assigneeIds = ['u1'],
  due: number | null = null
): Snapshot => ({
  title: 't',
  status,
  assigneeIds,
  due,
});
const history = (...states: [number, Snapshot][]): CardEvent[] =>
  states.map(([at, snapshot], index) => ({
    type: index ? 'changed' : 'baseline',
    at,
    snapshot,
  }));

describe('closing', () => {
  it('compares status names without case and spaces', () => {
    expect(isDone(' done ', DONE)).toBe(true);
    expect(isDone('Not done', DONE)).toBe(false);
    expect(isDone(null, DONE)).toBe(false);
  });

  it('does not count a card that was done when first seen', () => {
    expect(
      replay(history([1, card('Done')], [2, card('Done', ['u2'])]), DONE)
    ).toMatchObject({
      done: true,
      closure: null,
    });
  });

  it('fixes assignees and due date at the moment of closing', () => {
    const events = history(
      [1, card('To do')],
      [2, card('Done', ['u1', 'u2'], 9)],
      [3, card('Done', ['u3'], 99)]
    );
    expect(replay(events, DONE).closure).toEqual({
      at: 2,
      assigneeIds: ['u1', 'u2'],
      due: 9,
      from: 'To do',
    });
  });

  it('stays with the first closing when moved between done statuses', () => {
    const events = history(
      [1, card('To do')],
      [2, card('Done')],
      [3, card('Closed')]
    );
    expect(replay(events, DONE).closure?.at).toBe(2);
  });

  it('is gone after reopening and new after closing again', () => {
    const events = history(
      [1, card('To do')],
      [2, card('Done')],
      [3, card('To do')]
    );
    expect(replay(events, DONE)).toMatchObject({ done: false, closure: null });
    expect(
      replay([...events, ...history([4, card('Done', ['u9'])])], DONE).closure
    ).toMatchObject({
      at: 4,
      assigneeIds: ['u9'],
    });
    expect(
      replay(
        history([1, card('Done')], [2, card('To do')], [3, card('Done')]),
        DONE
      ).closure?.at
    ).toBe(3);
  });

  it('gives the same result live and from history, for random histories', () => {
    const statuses = [null, 'To do', 'Done', 'Closed', 'Shipped'];
    for (let run = 0; run < 200; run++) {
      const events = history(
        ...Array.from({ length: 8 }, (_, at): [number, Snapshot] => [
          at,
          card(statuses[Math.floor(Math.random() * statuses.length)]!, [
            `u${at % 3}`,
          ]),
        ])
      );
      let live: Progress | null = null;
      for (const { snapshot, at } of events)
        live = advance(live, snapshot, at, DONE);
      expect(live).toEqual(replay(events, DONE));
    }
  });
});

describe('the time of a change', () => {
  it('believes the board only within what is possible', () => {
    expect(changeTime(150, 180, 100, 200)).toBe(150);
    // Somebody's clock is wrong, or the time was made up.
    expect(changeTime(50, 180, 100, 200)).toBe(180);
    expect(changeTime(900, 180, 100, 200)).toBe(180);
    expect(changeTime(null, 900, 100, 200)).toBe(200);
    expect(changeTime(null, 10, 100, 200)).toBe(100);
  });
});

describe('who may read a doc', () => {
  it('follows the default role and the people named', () => {
    expect(
      readersOf({
        defaultRole: 'Manager',
        grants: [{ userId: 'o', role: 'Owner' }],
      })
    ).toEqual({
      openToAll: true,
      readerIds: ['o'],
    });
    expect(
      readersOf({
        defaultRole: 'None',
        grants: [
          { userId: 'o', role: 'Owner' },
          { userId: 'r', role: 'Reader' },
          { userId: 'n', role: 'None' },
        ],
      })
    ).toEqual({ openToAll: false, readerIds: ['o', 'r'] });
  });

  it('does not call a doc open when anybody is shut out or a role is new', () => {
    expect(
      readersOf({
        defaultRole: 'Editor',
        grants: [{ userId: 'n', role: 'None' }],
      }).openToAll
    ).toBe(false);
    expect(
      readersOf({ defaultRole: 'Something' as any, grants: [] }).openToAll
    ).toBe(false);
  });
});
