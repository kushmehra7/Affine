import { describe, expect, test } from 'vitest';

import { buildBoard } from './build';
import { BOARD_TEMPLATES, FINAL_STATUSES } from './templates';

test('template ids are unique', () => {
  const ids = BOARD_TEMPLATES.map(template => template.id);
  expect(ids).toHaveLength(8);
  expect(new Set(ids).size).toBe(ids.length);
});

describe.each(BOARD_TEMPLATES)('$name', template => {
  const field = (name: string) => template.fields.find(f => f.name === name);

  test('has the three core fields', () => {
    expect(field('Status')).toMatchObject({ id: 'status', type: 'select' });
    expect(field('Assignee')?.type).toBe('member');
    expect(field('Due date')?.type).toBe('date');
    for (const card of template.cards) {
      expect(card.values).not.toHaveProperty('assignee');
      expect(card.values).not.toHaveProperty('due-date');
    }
  });

  test('ends in one final status', () => {
    const status = field('Status');
    const names =
      status && 'options' in status ? status.options.map(o => o.value) : [];
    expect(FINAL_STATUSES).toContain(names.at(-1));
    for (const name of names.slice(0, -1)) {
      expect(name).not.toMatch(/\b(done|completed|closed)\b/i);
    }
  });

  test('has unique field and option ids', () => {
    const fieldIds = template.fields.map(f => f.id);
    expect(new Set(fieldIds).size).toBe(fieldIds.length);
    const optionIds = template.fields.flatMap(f =>
      'options' in f ? f.options.map(o => o.id) : []
    );
    expect(new Set(optionIds).size).toBe(optionIds.length);
  });

  test('hides only fields that exist and keeps the standard ones', () => {
    const fieldIds = template.fields.map(f => f.id);
    for (const id of template.hiddenFields) expect(fieldIds).toContain(id);
    for (const id of ['assignee', 'due-date', 'priority']) {
      expect(fieldIds).toContain(id);
      expect(template.hiddenFields).not.toContain(id);
    }
  });

  test('builds a board and a table over the same cards', () => {
    let next = 0;
    const { rows, database } = buildBoard(
      template,
      () => `id-${next++}`,
      color => color
    );
    expect(rows.length).toBeGreaterThanOrEqual(2);
    expect(rows.length).toBeLessThanOrEqual(3);
    expect(Object.keys(database.cells)).toEqual(rows.map(row => row.id));
    expect(database.views.map(view => view.mode)).toEqual(['kanban', 'table']);
    expect(database.views[0].groupBy?.columnId).toBe('status');
    expect(database.views[0].groupProperties?.at(-1)?.key).toBe('Ungroups');
    const status = template.fields.find(field => field.id === 'status');
    const options = status && 'options' in status ? status.options : [];
    expect(database.views[0].autoHide).toEqual({
      propertyId: 'status',
      columns: [options.at(-1)?.id],
      hours: 24,
    });
    expect(database.views[1]).not.toHaveProperty('autoHide');
    expect(
      database.views[0].columns
        .filter(column => 'hide' in column && column.hide)
        .map(column => column.id)
        .sort()
    ).toEqual([...template.hiddenFields].sort());
  });
});
