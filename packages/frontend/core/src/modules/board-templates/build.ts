import type { BoardCard, BoardField, BoardTemplate } from './templates';

const cellValue = (field: BoardField, value: BoardCard['values'][string]) => {
  if (!('options' in field)) return value;
  const toId = (name: unknown) => {
    const option = field.options.find(option => option.value === name);
    if (!option) {
      throw new Error(`Unknown option "${String(name)}" for ${field.name}`);
    }
    return option.id;
  };
  if (field.type === 'multi-select') {
    return (Array.isArray(value) ? value : [value]).map(toId);
  }
  return toId(value);
};

/** Turns a template into the plain props of a database block and its rows. */
export const buildBoard = (
  template: BoardTemplate,
  newId: () => string,
  colorOf: (color: string) => string
) => {
  const rows = template.cards.map(card => ({ id: newId(), title: card.title }));
  const cells = Object.fromEntries(
    template.cards.map((card, index) => [
      rows[index].id,
      Object.fromEntries(
        Object.entries(card.values).map(([columnId, value]) => {
          const field = template.fields.find(field => field.id === columnId);
          if (!field) throw new Error(`Unknown field "${columnId}"`);
          return [columnId, { columnId, value: cellValue(field, value) }];
        })
      ),
    ])
  );
  const columns = template.fields.map(field => ({
    id: field.id,
    name: field.name,
    type: field.type as string,
    data:
      'options' in field
        ? {
            options: field.options.map(option => ({
              ...option,
              color: colorOf(option.color),
            })),
          }
        : {},
  }));
  const status = template.fields.find(field => field.id === 'status');
  const finalStatus =
    status && 'options' in status ? status.options.at(-1) : undefined;
  const emptyFilter = () => ({ type: 'group', op: 'and', conditions: [] });
  const header = () => ({ titleColumn: 'title', iconColumn: 'type' });
  const views = [
    {
      id: newId(),
      name: 'Board',
      mode: 'kanban',
      columns: [
        { id: 'title' },
        ...template.fields.map(({ id }) =>
          template.hiddenFields.includes(id) ? { id, hide: true } : { id }
        ),
      ],
      cardFieldsChosen: true,
      filter: emptyFilter(),
      groupBy: {
        type: 'groupBy',
        columnId: 'status',
        name: 'select',
        hideEmpty: false,
      },
      header: header(),
      // Cards without a status go last, so the first real column starts the board.
      groupProperties: [
        ...(status && 'options' in status
          ? status.options.map(({ id }) => id)
          : []),
        'Ungroups',
      ].map(key => ({ key, hide: false, manuallyCardSort: [] })),
      // Finished cards leave the board after a day. They are only hidden.
      autoHide: {
        propertyId: 'status',
        columns: finalStatus ? [finalStatus.id] : [],
        hours: 24,
      },
    },
    {
      id: newId(),
      name: 'Table',
      mode: 'table',
      columns: [
        { id: 'title', width: 320 },
        ...template.fields.map(({ id }) => ({ id, width: 180 })),
      ],
      filter: emptyFilter(),
      header: header(),
    },
  ];
  return { rows, database: { columns, cells, views } };
};
