import * as Y from 'yjs';

export const toY = (value: unknown): unknown => {
  if (value instanceof Y.AbstractType) return value;
  if (Array.isArray(value)) return Y.Array.from(value.map(toY) as any[]);
  if (value && typeof value === 'object') {
    return new Y.Map(
      Object.entries(value).map(([key, item]) => [key, toY(item)])
    );
  }
  return value;
};

export interface TestCard {
  id: string;
  title: string | Y.Text;
  status?: string;
  assignees?: string[];
  due?: number;
  priority?: string;
  notes?: string;
  createdAt?: number;
  createdBy?: string;
}

export const STATUSES = ['To do', 'In progress', 'Done'];
const slug = (name: string) => name.toLowerCase().replaceAll(' ', '-');
export const statusId = (name: string) => `status-${slug(name)}`;

const block = (
  id: string,
  flavour: string,
  version: number,
  children: string[],
  props: object
) =>
  toY({
    'sys:id': id,
    'sys:flavour': flavour,
    'sys:version': version,
    'sys:children': children,
    ...props,
  });

/** A board stored the way the AFFiNE editor stores it. */
export function createBoard(cards: TestCard[] = [], statuses = STATUSES) {
  const doc = new Y.Doc();
  const blocks = doc.getMap('blocks');
  const options = (field: string, names: string[]) => ({
    options: names.map(name => ({
      id: `${field}-${slug(name)}`,
      value: name,
      color: 'grey',
    })),
  });
  doc.transact(() => {
    blocks.set(
      'page',
      block('page', 'affine:page', 2, ['note'], {
        'prop:title': new Y.Text('Board'),
      })
    );
    blocks.set('note', block('note', 'affine:note', 1, ['board'], {}));
    blocks.set(
      'board',
      block('board', 'affine:database', 3, [], {
        'prop:title': new Y.Text('Sprint'),
        'prop:cells': {},
        'prop:columns': [
          {
            id: 'status',
            name: 'Status',
            type: 'select',
            data: options('status', statuses),
          },
          { id: 'assignee', name: 'Assignee', type: 'member', data: {} },
          { id: 'due', name: 'Due date', type: 'date', data: {} },
          {
            id: 'priority',
            name: 'Priority',
            type: 'select',
            data: options('priority', ['High', 'Low']),
          },
          { id: 'notes', name: 'Notes', type: 'rich-text', data: {} },
        ],
        'prop:views': [
          {
            id: 'v1',
            name: 'Board',
            mode: 'kanban',
            groupBy: { type: 'groupBy', columnId: 'status' },
          },
        ],
      })
    );
    for (const card of cards) putCard(doc, card);
  });
  return doc;
}

const cellsOf = (doc: Y.Doc) =>
  (doc.getMap('blocks').get('board') as Y.Map<any>).get('prop:cells') as Y.Map<
    Y.Map<any>
  >;

export function setCell(
  doc: Y.Doc,
  cardId: string,
  columnId: string,
  value: unknown,
  extra = {}
) {
  const cells = cellsOf(doc);
  if (!cells.has(cardId)) cells.set(cardId, new Y.Map());
  cells
    .get(cardId)!
    .set(columnId, toY({ columnId, value, ...extra }) as Y.Map<any>);
}

export function putCard(doc: Y.Doc, card: TestCard) {
  const blocks = doc.getMap('blocks');
  blocks.set(
    card.id,
    block(card.id, 'affine:paragraph', 1, [], {
      'prop:type': 'text',
      'prop:text':
        typeof card.title === 'string' ? new Y.Text(card.title) : card.title,
      ...(card.createdAt && { 'prop:meta:createdAt': card.createdAt }),
      ...(card.createdBy && { 'prop:meta:createdBy': card.createdBy }),
    })
  );
  const children = (blocks.get('board') as Y.Map<any>).get(
    'sys:children'
  ) as Y.Array<string>;
  children.push([card.id]);
  if (card.status) setCell(doc, card.id, 'status', statusId(card.status));
  if (card.assignees) setCell(doc, card.id, 'assignee', card.assignees);
  if (card.due) setCell(doc, card.id, 'due', card.due);
  if (card.priority)
    setCell(doc, card.id, 'priority', `priority-${slug(card.priority)}`);
  if (card.notes) setCell(doc, card.id, 'notes', new Y.Text(card.notes));
}

export function removeCard(doc: Y.Doc, cardId: string) {
  const blocks = doc.getMap('blocks');
  const children = (blocks.get('board') as Y.Map<any>).get(
    'sys:children'
  ) as Y.Array<string>;
  children.delete(children.toArray().indexOf(cardId), 1);
  blocks.delete(cardId);
  cellsOf(doc).delete(cardId);
}
