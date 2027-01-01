/**
 * @vitest-environment happy-dom
 */

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type { ChangeEvent, ReactNode } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const state = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  people: [] as Record<string, unknown>[],
  access: [] as string[],
}));
const api = vi.hoisted(() => ({
  getSlackSettings: vi.fn(),
  updateSlackSettings: vi.fn(),
  sendSlackTest: vi.fn(),
  getSlackMembers: vi.fn(),
  syncSlackMembers: vi.fn(),
  linkSlackMember: vi.fn(),
}));
const team = vi.hoisted(() => ({
  api,
  me$: { isServiceAdmin: false },
  sharedSettingsChanged: vi.fn(),
}));

vi.mock('@affine/core/modules/team-service', async () => ({
  ...(await vi.importActual(
    '../../../../../../modules/team-service/hooks/use-team-data'
  )),
  TeamService: 'team',
  useTeamErrorText: () => (error: Error) => error.message,
}));
vi.mock('@affine/core/modules/module-access', () => ({
  useLastKnownModuleAccess: (key: string) => state.access.includes(key),
}));
vi.mock('../../access/member-picker', () => ({
  MemberPicker: ({ onPick }: { onPick: (id: string) => void }) => (
    <button onClick={() => onPick('member-1')}>pick</button>
  ),
}));
vi.mock('@affine/core/components/hooks/affine-async-hooks', () => ({
  useAsyncCallback: (callback: unknown) => callback,
}));
vi.mock('@toeverything/infra', () => ({
  useService: () => team,
  useLiveData: (value: unknown) => value,
}));
vi.mock('./board-names', () => ({ BoardNames: () => <p>board names</p> }));
vi.mock('@affine/i18n', () => ({
  useI18n: () =>
    new Proxy(
      {},
      {
        get: (_, key: string) => () =>
          key.endsWith('week-days') ? 'Su,Mo,Tu,We,Th,Fr,Sa' : key,
      }
    ),
}));
vi.mock('../setting', () => ({
  IntegrationSettingHeader: () => null,
  IntegrationSettingItem: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
}));
vi.mock('@affine/component', () => ({
  Avatar: () => null,
  Checkbox: ({
    label,
    checked,
    onChange,
  }: {
    label: string;
    checked: boolean;
    onChange: (event: unknown, checked: boolean) => void;
  }) => (
    <input
      type="checkbox"
      aria-label={label}
      checked={checked}
      onChange={event => onChange(event, event.target.checked)}
    />
  ),
  Menu: ({ children, items }: { children: ReactNode; items: ReactNode }) => (
    <div>
      {children}
      {items}
    </div>
  ),
  Skeleton: () => <div data-testid="skeleton" />,
  Switch: () => null,
  ErrorMessage: ({ children }: { children: ReactNode }) => <p>{children}</p>,
  Button: ({
    children,
    disabled,
    onClick,
  }: {
    children: ReactNode;
    disabled?: boolean;
    onClick?: () => void;
  }) => (
    <button disabled={disabled} onClick={onClick}>
      {children}
    </button>
  ),
  Input: ({
    onChange,
    status: _status,
    ...props
  }: {
    onChange: (value: string) => void;
    status?: string;
  }) => (
    <input
      {...props}
      onChange={(event: ChangeEvent<HTMLInputElement>) =>
        onChange(event.target.value)
      }
    />
  ),
  notify: { success: vi.fn(), error: vi.fn() },
  useConfirmModal: () => ({
    openConfirmModal: ({ onConfirm }: { onConfirm: () => void }) => onConfirm(),
  }),
}));

import { SlackSettingPanel } from './setting-panel';

const key = (name: string) => `com.affine.integration.slack.${name}`;
const type = (name: string, value: string) =>
  fireEvent.change(screen.getByLabelText(key(name)), { target: { value } });
const button = (name: string) =>
  screen.getByRole<HTMLButtonElement>('button', { name });

const open = async () => {
  render(<SlackSettingPanel />);
  await screen.findByLabelText(key('token'));
};

beforeEach(() => {
  vi.clearAllMocks();
  state.access = ['slack.configure', 'slack.viewPeople'];
  state.people = [];
  team.me$ = { isServiceAdmin: false };
  state.settings = {
    enabled: true,
    hasBotToken: true,
    summaryChannelId: 'C0123ABCD',
    updatesChannelId: null,
    timezone: 'Asia/Kolkata',
    morningTime: '09:30',
    eveningTime: '18:30',
    morningEnabled: true,
    eveningEnabled: true,
    dmSummaryEnabled: false,
    dmTaskUpdatesEnabled: false,
    channelShows: 'high',
    daysOff: [7],
  };
  api.getSlackSettings.mockImplementation(async () => state.settings);
  api.updateSlackSettings.mockImplementation(async () => state.settings);
  api.getSlackMembers.mockImplementation(async () => state.people);
  api.syncSlackMembers.mockResolvedValue([]);
  api.linkSlackMember.mockResolvedValue({});
});
afterEach(cleanup);

test('shows loading, then an error, and loads again only on request', async () => {
  api.getSlackSettings.mockRejectedValue(new Error('It is down.'));
  render(<SlackSettingPanel />);
  expect(screen.getAllByTestId('skeleton').length).toBeGreaterThan(0);
  await screen.findByText(/It is down/);
  expect(api.getSlackSettings).toHaveBeenCalledTimes(1);
  fireEvent.click(button('Retry'));
  await waitFor(() => expect(api.getSlackSettings).toHaveBeenCalledTimes(2));
});

test('sends only changed fields and clears the token after saving', async () => {
  await open();
  type('token', 'example-token');
  type('updates-channel', '#task-updates');
  fireEvent.click(button('Save'));
  await waitFor(() =>
    expect(screen.getByLabelText<HTMLInputElement>(key('token')).value).toBe('')
  );
  expect(api.updateSlackSettings).toHaveBeenCalledExactlyOnceWith({
    updatesChannelId: '#task-updates',
    botToken: 'example-token',
  });
  expect(team.sharedSettingsChanged).not.toHaveBeenCalled();
});

test('tells the dashboards about a new time zone', async () => {
  await open();
  type('timezone', 'Europe/Berlin');
  fireEvent.click(button('Save'));
  await waitFor(() => expect(team.sharedSettingsChanged).toHaveBeenCalled());
});

test('blocks saving an invalid time and testing unsaved changes', async () => {
  await open();
  expect(button(key('test')).disabled).toBe(false);
  type('morning-time', '');
  screen.getByText(key('time.invalid'));
  expect(button('Save').disabled).toBe(true);
  expect(button(key('test')).disabled).toBe(true);
});

test('removes the token', async () => {
  await open();
  fireEvent.click(button(key('token.remove')));
  await waitFor(() =>
    expect(api.updateSlackSettings).toHaveBeenCalledWith({ botToken: null })
  );
});

const PEOPLE = [
  {
    slackUserId: 'U1',
    name: 'one',
    affineUserId: 'a1',
    affineName: 'By link',
    linked: true,
  },
  {
    slackUserId: 'U2',
    name: 'two',
    affineUserId: 'a2',
    affineName: 'By email',
    linked: false,
  },
  { slackUserId: 'U3', name: 'three', affineUserId: null, linked: false },
];

test('lists people with their match and fetches from the summary channel', async () => {
  state.people = PEOPLE;
  await open();
  await screen.findByText('By link');
  screen.getByText(key('people.unmatched'));
  fireEvent.click(button(key('people.fetch')));
  await waitFor(() => expect(api.syncSlackMembers).toHaveBeenCalledWith(null));
});

test('links people, and removes only links', async () => {
  state.people = PEOPLE;
  await open();
  await screen.findByText('By link');
  fireEvent.click(screen.getAllByText('pick')[2]);
  await waitFor(() =>
    expect(api.linkSlackMember).toHaveBeenCalledWith('member-1', 'U3')
  );
  // by link only: exactly one button
  fireEvent.click(button(key('people.unlink')));
  await waitFor(() =>
    expect(api.linkSlackMember).toHaveBeenCalledWith('a1', null)
  );
});

test('people who may only see the list get no settings and no links', async () => {
  state.access = ['slack.viewPeople'];
  state.people = PEOPLE;
  render(<SlackSettingPanel />);
  await screen.findByText('By link');
  expect(api.getSlackSettings).not.toHaveBeenCalled();
  expect(screen.queryByLabelText(key('token'))).toBeNull();
  expect(screen.queryByText('pick')).toBeNull();
  expect(button(key('people.fetch')).disabled).toBe(false);
});

test('saves the days off and what the channel shows', async () => {
  await open();
  const day = (name: string) => screen.getByLabelText<HTMLInputElement>(name);
  expect(day('Su').checked).toBe(true);
  expect(day('Mo').checked).toBe(false);
  fireEvent.click(day('Sa'));
  fireEvent.click(day('Mo'));
  fireEvent.click(day('Su'));
  fireEvent.change(screen.getByLabelText(key('channel-shows')), {
    target: { value: 'all' },
  });
  fireEvent.click(button('Save'));
  await waitFor(() =>
    expect(api.updateSlackSettings).toHaveBeenCalledWith({
      daysOff: [1, 6],
      channelShows: 'all',
    })
  );
});

test('service admins match names, also without rights for Slack', () => {
  state.access = [];
  const { unmount } = render(<SlackSettingPanel />);
  expect(screen.queryByText('board names')).toBeNull();
  unmount();
  team.me$ = { isServiceAdmin: true };
  render(<SlackSettingPanel />);
  screen.getByText('board names');
  expect(api.getSlackSettings).not.toHaveBeenCalled();
});
