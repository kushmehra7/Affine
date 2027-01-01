/**
 * @vitest-environment happy-dom
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const h = vi.hoisted(() => ({
  team: {
    api: {
      getAssigneeNames: vi.fn(),
      matchAssigneeName: vi.fn(),
      resetAssigneeName: vi.fn(),
    },
    sharedSettingsChanged: vi.fn(),
  },
  notify: { error: vi.fn() },
}));

vi.mock('@affine/component', () => ({
  Button: ({ children, onClick, disabled }: any) => (
    <button onClick={onClick} disabled={disabled}>
      {children}
    </button>
  ),
  Menu: ({ children, items }: any) => (
    <>
      {children}
      {items}
    </>
  ),
  notify: h.notify,
}));
vi.mock('@affine/core/components/hooks/affine-async-hooks', () => ({
  useAsyncCallback: (fn: unknown) => fn,
}));
vi.mock('@affine/core/modules/team-service', async () => ({
  ...(await vi.importActual(
    '../../../../../../modules/team-service/hooks/use-team-data'
  )),
  TeamService: 'team',
  useTeamErrorText: () => (error: Error) => error.message,
}));
vi.mock('@affine/i18n', () => ({
  useI18n: () =>
    new Proxy(
      {},
      {
        get: (_, key) => (options?: { names: string }) =>
          `${String(key).split('.').pop()}${options ? ` ${options.names}` : ''}`,
      }
    ),
}));
vi.mock('@toeverything/infra', () => ({ useService: () => h.team }));
vi.mock('./fields', () => ({ SlackLoading: () => <p>loading</p> }));
vi.mock('../../access/member-picker', () => ({
  MemberPicker: ({ onPick }: any) => (
    <button onClick={() => onPick('u9')}>pick</button>
  ),
}));

import { BoardNames } from './board-names';

const { api } = h.team;
const base = { userId: null, userName: null, candidates: [] };
const NAMES = [
  { ...base, name: 'Robin', userId: 'u1', userName: 'Robin S', source: 'auto' },
  { ...base, name: 'Kim', userId: 'u2', userName: 'Kim T', source: 'manual' },
  { ...base, name: 'Visitor', source: 'manual' },
  { ...base, name: 'Unknown', source: 'none' },
  {
    ...base,
    name: 'Sam',
    source: 'none',
    candidates: [
      { userId: 'u3', name: 'Sam One' },
      { userId: 'u4', name: 'Sam Two' },
    ],
  },
];
const row = (name: string) => within(screen.getByLabelText(name));

beforeEach(() => {
  api.getAssigneeNames.mockResolvedValue(NAMES);
  api.matchAssigneeName.mockResolvedValue(NAMES);
  api.resetAssigneeName.mockResolvedValue(NAMES);
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

test('says for each name who it is and how that was decided', async () => {
  render(<BoardNames />);
  await screen.findByLabelText('Robin');
  row('Robin').getByText('auto');
  row('Robin').getByText(/Robin S/);
  row('Kim').getByText('manual');
  row('Visitor').getByText(/is-nobody/);
  row('Unknown').getByText('none');
  row('Sam').getByText('several Sam One, Sam Two');
  // only a choice can be taken back
  expect(screen.getAllByText('reset')).toHaveLength(2);
  expect(row('Visitor').queryByText('nobody')).toBeNull();
});

test('changes a match and tells the dashboards', async () => {
  render(<BoardNames />);
  await screen.findByLabelText('Sam');
  fireEvent.click(row('Sam').getByText('pick'));
  await waitFor(() =>
    expect(h.team.sharedSettingsChanged).toHaveBeenCalledTimes(1)
  );
  expect(api.matchAssigneeName).toHaveBeenLastCalledWith('Sam', 'u9');
  fireEvent.click(row('Robin').getByText('nobody'));
  await waitFor(() =>
    expect(api.matchAssigneeName).toHaveBeenLastCalledWith('Robin', null)
  );
  await waitFor(() =>
    expect(row('Kim').getByText<HTMLButtonElement>('reset').disabled).toBe(
      false
    )
  );
  fireEvent.click(row('Kim').getByText('reset'));
  await waitFor(() =>
    expect(api.resetAssigneeName).toHaveBeenCalledWith('Kim')
  );
});

test('shows problems with loading and saving', async () => {
  api.getAssigneeNames.mockRejectedValueOnce(new Error('It is down.'));
  render(<BoardNames />);
  await screen.findByText('It is down.');
  fireEvent.click(screen.getByText('Retry'));
  await screen.findByLabelText('Kim');
  api.resetAssigneeName.mockRejectedValue(new Error('Not now.'));
  fireEvent.click(row('Kim').getByText('reset'));
  await waitFor(() =>
    expect(h.notify.error).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Not now.' })
    )
  );
  expect(h.team.sharedSettingsChanged).not.toHaveBeenCalled();
});
