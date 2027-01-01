/**
 * @vitest-environment happy-dom
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const h = vi.hoisted(() => ({
  status: 'ready',
  me: null as null | { isOwner: boolean; isServiceAdmin: boolean },
  api: {
    getAccess: vi.fn(),
    updateAccess: vi.fn(),
    resetAccess: vi.fn(),
    getPeople: vi.fn(),
    setPeople: vi.fn(),
    getViewOnlyPeople: vi.fn(),
    applyViewOnly: vi.fn(),
    undoViewOnly: vi.fn(),
  },
  refresh: vi.fn(),
  notify: { success: vi.fn(), error: vi.fn() },
}));

vi.mock('@affine/component', () => ({
  Button: ({ children, onClick, disabled }: any) => (
    <button onClick={onClick} disabled={disabled}>
      {children}
    </button>
  ),
  Checkbox: ({ label, checked, onChange }: any) => (
    <input
      type="checkbox"
      aria-label={label}
      checked={checked}
      onChange={e => onChange(e, e.target.checked)}
    />
  ),
  Menu: ({ children, items }: any) => (
    <div>
      {children}
      {items}
    </div>
  ),
  Skeleton: () => <div data-testid="skeleton" />,
  notify: h.notify,
  useConfirmModal: () => ({
    openConfirmModal: ({ onConfirm }: any) => onConfirm(),
  }),
}));
vi.mock('@affine/component/setting-components', () => ({
  SettingHeader: ({ title }: any) => <h1>{title}</h1>,
}));
vi.mock('@affine/core/components/hooks/affine-async-hooks', () => ({
  useAsyncCallback: (fn: unknown) => fn,
}));
vi.mock('@affine/core/modules/team-service', async () => ({
  ...(await vi.importActual('../../../../../modules/team-service/error')),
  ...(await vi.importActual('../../../../../modules/team-service/types')),
  ...(await vi.importActual(
    '../../../../../modules/team-service/hooks/use-team-data'
  )),
  TeamService: 'team',
  useTeamErrorText: () => (error: Error) => error.message,
}));
vi.mock('@affine/i18n', () => ({
  useI18n: () =>
    new Proxy({}, { get: (_, key) => () => String(key).split('.').pop() }),
}));
const team = vi.hoisted(() => ({
  status$: 'status',
  me$: 'me',
  api: h.api,
  refresh: h.refresh,
}));
vi.mock('@toeverything/infra', () => ({
  useService: () => team,
  useLiveData: (key: 'status' | 'me') => h[key],
}));
vi.mock('./members', () => ({
  MembersProvider: ({ children }: any) => children,
  useHasLeft: (id: string) => id === 'gone',
}));
vi.mock('./protected-fields', () => ({ ProtectedFieldsSetting: () => null }));
vi.mock('./member-picker', () => ({
  MemberPicker: ({ onPick }: any) => (
    <button onClick={() => onPick('new')}>pick</button>
  ),
}));
vi.mock('./people', () => ({
  Person: ({ userId }: any) => <span>{userId}</span>,
  People: ({ label, userIds, readonly, onAdd, onRemove }: any) => (
    <div role="group" aria-label={label}>
      {userIds.map((id: string) => (
        <button key={id} onClick={() => onRemove(id)}>
          {id}
        </button>
      ))}
      {readonly ? null : <button onClick={() => onAdd('new')}>add</button>}
    </div>
  ),
}));
vi.mock('./styles.css', () => ({
  stack: '',
  module: '',
  moduleTitle: '',
  action: '',
  actionTitle: '',
  secondary: '',
  wrapRow: '',
  role: '',
  actions: '',
  message: '',
}));

import { AccessControlSetting } from './index';

const action = {
  key: 'future.use',
  label: 'Use the future module',
  description: null,
  allowedRoles: ['Admin'],
  allowedUserIds: ['u1'],
  deniedUserIds: [],
  isDefault: false,
};
const box = (name: string) => screen.getByLabelText<HTMLInputElement>(name);
const open = async () => {
  const view = render(<AccessControlSetting />);
  await screen.findByText('Future module');
  return view;
};

beforeEach(() => {
  h.status = 'ready';
  h.me = { isOwner: false, isServiceAdmin: true };
  h.api.getAccess.mockResolvedValue([
    { module: 'future', label: 'Future module', actions: [action] },
  ]);
  h.api.updateAccess.mockResolvedValue(action);
  h.api.resetAccess.mockResolvedValue(action);
  h.api.getPeople.mockResolvedValue(['u1', 'gone']);
  h.api.setPeople.mockImplementation(async (_, ids) => ids);
  h.api.getViewOnlyPeople.mockResolvedValue([
    { userId: 'reader', docs: 3 },
    { userId: 'gone', docs: 1 },
  ]);
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe('AccessControlSetting', () => {
  test('offers the roles that the service knows', async () => {
    await open();
    expect(
      screen
        .getAllByRole('checkbox')
        .map(item => item.getAttribute('aria-label'))
    ).toEqual(['Owner', 'Admin', 'Collaborator', 'External']);
    expect(box('Admin').checked).toBe(true);
    expect(box('External').checked).toBe(false);
  });

  test('keeps Owner on and locked', async () => {
    await open();
    fireEvent.click(box('Owner'));
    expect(box('Owner').checked).toBe(true);
    expect(screen.getByText<HTMLButtonElement>('Save').disabled).toBe(true);
  });

  test('saves the edited roles and refreshes the own access', async () => {
    await open();
    fireEvent.click(box('External'));
    fireEvent.click(screen.getByText('Save'));
    await vi.waitFor(() => expect(h.notify.success).toHaveBeenCalled());
    expect(h.api.updateAccess).toHaveBeenCalledWith('future.use', {
      allowedRoles: ['Owner', 'Admin', 'External'],
      allowedUserIds: ['u1'],
      deniedUserIds: [],
    });
    expect(h.refresh).toHaveBeenCalled();
  });

  test('keeps the edit when saving fails and while the service is down', async () => {
    h.api.updateAccess.mockRejectedValue(new Error('down'));
    const { rerender } = await open();
    fireEvent.click(box('External'));
    fireEvent.click(screen.getByText('Save'));
    await vi.waitFor(() => expect(h.notify.error).toHaveBeenCalled());
    h.status = 'unavailable';
    rerender(<AccessControlSetting />);
    expect(box('External').checked).toBe(true);
  });

  test('resets to default', async () => {
    await open();
    fireEvent.click(screen.getByText('reset'));
    await vi.waitFor(() =>
      expect(h.api.resetAccess).toHaveBeenCalledWith('future.use')
    );
  });

  test('changes the newest version of a list, also with people who left', async () => {
    await open();
    const list = await screen.findByTestId('team-people:tasks-only');
    h.api.getPeople.mockResolvedValue(['u1', 'gone', 'meanwhile']);
    fireEvent.click(await within(list).findByText('add'));
    await vi.waitFor(() =>
      expect(h.api.setPeople).toHaveBeenCalledWith('tasks-only', [
        'u1',
        'gone',
        'meanwhile',
        'new',
      ])
    );
    fireEvent.click(await within(list).findByText('gone'));
    await vi.waitFor(() =>
      expect(h.api.setPeople).toHaveBeenLastCalledWith('tasks-only', [
        'u1',
        'meanwhile',
      ])
    );
  });

  test('only the owner chooses service admins and view-only people', async () => {
    await open();
    const admins = await screen.findByTestId('team-people:admins');
    await within(admins).findByText('u1');
    expect(within(admins).queryByText('add')).toBeNull();
    expect(screen.queryByTestId('team-view-only')).toBeNull();
    expect(h.api.getViewOnlyPeople).not.toHaveBeenCalled();
    cleanup();

    h.me = { isOwner: true, isServiceAdmin: true };
    await open();
    const again = await screen.findByTestId('team-people:admins');
    await within(again).findByText('add');
    screen.getByTestId('team-view-only');
  });

  test('applies view-only to all docs of the chosen person', async () => {
    h.me = { isOwner: true, isServiceAdmin: true };
    const step = { changed: 1, alreadyDone: 0, ownDocs: [], failed: [] };
    h.api.applyViewOnly
      .mockResolvedValueOnce({ ...step, remaining: 1, next: 'd1' })
      .mockResolvedValueOnce({ ...step, remaining: 0, next: null });
    await open();
    const section = screen.getByTestId('team-view-only');
    fireEvent.click(await within(section).findByText('pick'));
    // "gone" cannot be set again, only undone
    expect(within(section).getAllByText('again')).toHaveLength(1);
    expect(within(section).getAllByText('undo')).toHaveLength(2);
    fireEvent.click(within(section).getByText('apply'));
    await within(section).findByText('result');
    expect(
      h.api.applyViewOnly.mock.calls.map(call => call.slice(0, 2))
    ).toEqual([
      ['new', null],
      ['new', 'd1'],
    ]);
    expect(h.api.getViewOnlyPeople).toHaveBeenCalledTimes(2);
  });

  test('shows a load error once and asks again only on request', async () => {
    h.api.getAccess.mockRejectedValue(new Error('down'));
    render(<AccessControlSetting />);
    await screen.findByText(/load-error/);
    expect(h.api.getAccess).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText('retry'));
    await vi.waitFor(() => expect(h.api.getAccess).toHaveBeenCalledTimes(2));
  });

  test.each([
    ['ready', { isOwner: false, isServiceAdmin: false }, 'forbidden'],
    ['unavailable', null, 'message'],
    ['absent', null, 'absent'],
  ])('shows no settings when %s', (status, me, text) => {
    h.status = status;
    h.me = me;
    render(<AccessControlSetting />);
    screen.getByText(text);
    expect(h.api.getAccess).not.toHaveBeenCalled();
    expect(h.api.getPeople).not.toHaveBeenCalled();
  });
});
