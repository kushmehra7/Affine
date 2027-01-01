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
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const h = vi.hoisted(() => ({
  access: [] as string[],
  api: {
    getMcpTokens: vi.fn(),
    createMcpToken: vi.fn(),
    revokeMcpToken: vi.fn(),
  },
  notify: { success: vi.fn(), error: vi.fn() },
}));
const team = vi.hoisted(() => ({ api: h.api }));

vi.mock('@affine/component', () => ({
  Button: ({ children, onClick, disabled }: any) => (
    <button onClick={onClick} disabled={disabled}>
      {children}
    </button>
  ),
  ErrorMessage: ({ children }: any) => <p>{children}</p>,
  Input: ({ value, onChange }: any) => (
    <input
      data-testid="name"
      value={value}
      onChange={event => onChange(event.target.value)}
    />
  ),
  Modal: ({ children }: any) => <div role="dialog">{children}</div>,
  Skeleton: () => null,
  notify: h.notify,
  useConfirmModal: () => ({
    openConfirmModal: ({ onConfirm }: any) => onConfirm(),
  }),
}));
vi.mock('@affine/core/components/hooks/affine-async-hooks', () => ({
  useAsyncCallback: (fn: unknown) => fn,
}));
vi.mock('@affine/core/modules/module-access', () => ({
  useLastKnownModuleAccess: (key: string) => h.access.includes(key),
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
        get: (_, key) => () =>
          String(key).replace('com.affine.integration.', ''),
      }
    ),
}));
vi.mock('@toeverything/infra', () => ({ useService: () => team }));
vi.mock('../setting', () => ({ IntegrationSettingHeader: () => null }));
vi.mock('../mcp-server/MCP.inline.svg', () => ({ default: '' }));

import { TaskAssistantPanel } from './setting-panel';

const SECRET = 'tsmcp_example';
const token = {
  id: 't1',
  name: 'Laptop',
  scope: 'read',
  hint: '…mple',
  createdAt: '2026-01-01T00:00:00Z',
  expiresAt: '2026-04-01T00:00:00Z',
  lastUsedAt: null,
  revokedAt: null,
  revokedReason: null,
  status: 'active',
};
const CREATE = 'task-assistant.create.title';
const AGREE = 'task-assistant.create.agree';

beforeEach(() => {
  h.access = ['mcp.read'];
  h.api.getMcpTokens.mockResolvedValue([token]);
  h.api.createMcpToken.mockResolvedValue({
    ...token,
    token: SECRET,
    url: 'https://docs.example.com/team-api/mcp',
  });
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

test('asks for consent first and shows the token once', async () => {
  render(<TaskAssistantPanel />);
  fireEvent.click(await screen.findByText(CREATE));
  screen.getByText('task-assistant.consent');
  expect(h.api.createMcpToken).not.toHaveBeenCalled();
  // writing is not allowed here, so it is not offered
  expect(screen.queryByText('task-assistant.scope.read-write')).toBeNull();

  fireEvent.click(screen.getByText(AGREE));
  await screen.findByText(SECRET);
  expect(h.api.createMcpToken).toHaveBeenCalledWith({
    name: 'Claude Code',
    scope: 'read',
    expiresInDays: 90,
  });
  // the command names the variable and never holds the token
  const command = screen.getByText(/^claude mcp add/).textContent;
  expect(command).toBe(
    "claude mcp add --transport http --scope user affine-tasks https://docs.example.com/team-api/mcp --header 'Authorization: Bearer ${AFFINE_TASKS_TOKEN}'"
  );

  fireEvent.click(screen.getByText('mcp-server.action.done'));
  expect(screen.queryByText(SECRET)).toBeNull();
  fireEvent.click(screen.getByText(CREATE));
  expect(screen.queryByText(SECRET)).toBeNull();
});

test('stays on the form when creating fails', async () => {
  h.api.createMcpToken.mockRejectedValue(new Error('Too many tokens.'));
  render(<TaskAssistantPanel />);
  fireEvent.click(await screen.findByText(CREATE));
  fireEvent.click(screen.getByText(AGREE));
  await waitFor(() =>
    expect(h.notify.error).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Too many tokens.' })
    )
  );
  screen.getByText(AGREE);
});

test('without the right to use it tokens can still be revoked', async () => {
  h.access = [];
  h.api.revokeMcpToken.mockResolvedValue({
    ...token,
    affineSessionEnded: false,
  });
  render(<TaskAssistantPanel />);
  fireEvent.click(await screen.findByText('mcp-server.action.revoke'));
  expect(screen.queryByText(CREATE)).toBeNull();
  await waitFor(() =>
    expect(h.notify.error).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'task-assistant.session-open' })
    )
  );
  expect(h.api.revokeMcpToken).toHaveBeenCalledWith('t1');
});
