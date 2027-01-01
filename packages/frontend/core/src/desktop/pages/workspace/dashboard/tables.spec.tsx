/**
 * @vitest-environment happy-dom
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

const h = vi.hoisted(() => ({ matchNames: null as null | (() => void) }));
vi.mock('@affine/component', () => ({
  Avatar: ({ name }: any) => <i data-testid={`avatar:${name}`} />,
  Button: ({ children, onClick }: any) => (
    <button onClick={onClick}>{children}</button>
  ),
}));
vi.mock('@affine/core/modules/workbench', () => ({
  WorkbenchLink: ({ children }: any) => <a>{children}</a>,
}));
vi.mock('@affine/i18n', () => ({
  useI18n: () =>
    new Proxy({}, { get: (_, key) => () => String(key).split('.').pop() }),
}));
vi.mock('./use-match-names', () => ({ useMatchNames: () => h.matchNames }));

import { ClosedCardsTable, PeopleTable } from './tables';

const figures = {
  avatarUrl: null,
  open: 1,
  closed: 2,
  overdue: 0,
  avgCloseHours: null,
  onTimeRate: null,
};
const member = { ...figures, userId: 'u1', matched: true, name: 'Kim Test' };
const name = {
  ...figures,
  userId: 'name:Robin',
  matched: false,
  name: 'Robin',
};

afterEach(cleanup);

test('names without a member have no avatar', () => {
  h.matchNames = null;
  render(<PeopleTable people={[member, name]} />);
  screen.getByText('Robin');
  screen.getByTestId('avatar:Kim Test');
  expect(screen.queryByTestId('avatar:Robin')).toBeNull();
  // this person may not match names
  expect(screen.queryByText('unmatched')).toBeNull();
});

test('the hint is for those who can match names, when there are any', () => {
  h.matchNames = vi.fn();
  const { rerender } = render(<PeopleTable people={[member]} />);
  expect(screen.queryByText('unmatched')).toBeNull();
  rerender(<PeopleTable people={[member, name]} />);
  fireEvent.click(screen.getByText('match-names'));
  expect(h.matchNames).toHaveBeenCalled();
});

test('closed tasks show names, priority and the status before', () => {
  render(
    <ClosedCardsTable
      timezone="UTC"
      cards={[
        {
          docId: 'd',
          cardId: 'c',
          title: 'Paint the fence',
          assigneeIds: ['u1', 'name:Robin'],
          assigneeNames: ['Kim Test', 'Robin'],
          priority: 'High',
          previousStatus: 'Review',
          deleted: false,
          closedAt: '2026-01-02T00:00:00Z',
          closeHours: 3,
          onTime: null,
        },
      ]}
    />
  );
  expect(screen.getAllByRole('cell').map(cell => cell.textContent)).toEqual([
    'Paint the fence',
    'Kim Test, Robin',
    'High',
    'Review',
    '2 Jan 2026',
    '3 h',
    '—',
  ]);
});
