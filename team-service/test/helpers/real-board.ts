import * as Y from 'yjs';

import { setCell, toY } from './board.js';

/** The columns and options of the team's own board. The cards are made up. */
export const STATUS = [
  'Deploying',
  'Verifying the Fix',
  'Fixing Problem',
  'Problem Confirmed',
  'Verifying the Problem',
  'Reported',
  'Todo',
  'In Progress',
  'Done',
];
export const PEOPLE = [
  'Robin',
  'Tomas Sir',
  'Alex SIr',
  'Jamie Sir',
  'Christopher Sir',
];

export interface RealCard {
  id: string;
  title: string;
  status?: string;
  priority?: 'High' | 'Mid' | 'Low';
  to?: string;
  progress?: number;
  due?: number;
}

const optionId = (names: string[], name: string) => `o${names.indexOf(name)}`;
const options = (names: string[]) => ({
  options: names.map((value, index) => ({
    id: `o${index}`,
    value,
    color: 'grey',
  })),
});

export const setReal = (
  doc: Y.Doc,
  id: string,
  { status, priority, to, progress, due }: Partial<RealCard>
) => {
  if (status) setCell(doc, id, 'c-status', optionId(STATUS, status));
  if (priority)
    setCell(doc, id, 'c-prio', optionId(['High', 'Mid', 'Low'], priority));
  if (to) setCell(doc, id, 'c-to', optionId(PEOPLE_IN.get(doc) ?? PEOPLE, to));
  if (progress !== undefined) setCell(doc, id, 'c-progress', progress);
  if (due) setCell(doc, id, 'c-due', due);
};
const PEOPLE_IN = new WeakMap<Y.Doc, string[]>();

export function createRealBoard(cards: RealCard[], people = PEOPLE) {
  const doc = new Y.Doc();
  PEOPLE_IN.set(doc, people);
  const blocks = doc.getMap('blocks');
  const block = (
    id: string,
    flavour: string,
    version: number,
    children: string[],
    props: object
  ) =>
    blocks.set(
      id,
      toY({
        'sys:id': id,
        'sys:flavour': flavour,
        'sys:version': version,
        'sys:children': children,
        ...props,
      })
    );
  doc.transact(() => {
    block('page', 'affine:page', 2, ['note'], {
      'prop:title': new Y.Text('Page'),
    });
    block('note', 'affine:note', 1, ['board'], {});
    block(
      'board',
      'affine:database',
      3,
      cards.map(({ id }) => id),
      {
        // The real board has no title.
        'prop:title': new Y.Text(''),
        'prop:cells': {},
        'prop:columns': [
          {
            id: 'c-status',
            name: 'Status',
            type: 'select',
            data: options(STATUS),
          },
          {
            id: 'c-prio',
            name: 'Priority',
            type: 'select',
            data: options(['High', 'Mid', 'Low']),
          },
          {
            id: 'c-to',
            name: 'Work Assigned to',
            type: 'select',
            data: options(people),
          },
          { id: 'c-due', name: 'DeadLine', type: 'date', data: {} },
          {
            id: 'c-cat',
            name: 'Category',
            type: 'select',
            data: options(['Bug']),
          },
          { id: 'c-desc', name: 'Description', type: 'rich-text', data: {} },
          { id: 'c-progress', name: 'Progress', type: 'progress', data: {} },
          { id: 'c-proof', name: 'Attach Proof', type: 'rich-text', data: {} },
          { id: 'c-by', name: 'Created By', type: 'rich-text', data: {} },
          {
            id: 'c-created',
            name: 'Issue Created Date',
            type: 'date',
            data: {},
          },
          { id: 'c-est', name: 'Estimated Time', type: 'rich-text', data: {} },
        ],
        'prop:views': [
          {
            id: 'v',
            name: 'Kanban',
            mode: 'kanban',
            groupBy: { type: 'groupBy', columnId: 'c-status' },
          },
        ],
      }
    );
    for (const card of cards) {
      block(card.id, 'affine:paragraph', 1, [], {
        'prop:type': 'text',
        'prop:text': new Y.Text(card.title),
      });
    }
  });
  for (const card of cards) setReal(doc, card.id, card);
  return doc;
}
