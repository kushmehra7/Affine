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
import { afterEach, expect, test, vi } from 'vitest';

const h = vi.hoisted(() => ({
  api: { getProtectedFields: vi.fn(), setProtectedFields: vi.fn() },
  refresh: vi.fn(),
  notify: { success: vi.fn(), error: vi.fn() },
}));
const team = vi.hoisted(() => ({ api: h.api, refresh: h.refresh }));
vi.mock('@affine/component', () => ({
  Button: ({ children, onClick }: any) => (
    <button onClick={onClick}>{children}</button>
  ),
  Checkbox: ({ label, checked, disabled, onChange }: any) => (
    <input
      type="checkbox"
      aria-label={label}
      checked={checked}
      disabled={disabled}
      onChange={e => onChange(e, e.target.checked)}
    />
  ),
  Skeleton: () => null,
  notify: h.notify,
}));
vi.mock('@affine/core/components/hooks/affine-async-hooks', () => ({
  useAsyncCallback: (fn: unknown) => fn,
}));
vi.mock('@affine/core/modules/team-service', async () => ({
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
vi.mock('@toeverything/infra', () => ({ useService: () => team }));
vi.mock(
  './styles.css',
  () => new Proxy({}, { get: () => '', has: () => true })
);

import { ProtectedFieldsSetting } from './protected-fields';

const box = (name: string) => screen.getByLabelText<HTMLInputElement>(name);

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

test('shows the choices and saves on top of the newest state', async () => {
  const state = {
    dueDate: true,
    names: ['priority', 'Old column'],
    available: ['Priority', 'Category'],
  };
  h.api.getProtectedFields.mockResolvedValueOnce(state);
  render(<ProtectedFieldsSetting />);
  await screen.findByLabelText('due-date');
  expect(box('due-date').checked).toBe(true);
  expect(box('Priority').checked).toBe(true);
  expect(box('Category').checked).toBe(false);
  expect(box('Old column').checked).toBe(true);

  // Somebody else switched the due date off in the meantime.
  h.api.getProtectedFields.mockResolvedValueOnce({ ...state, dueDate: false });
  h.api.setProtectedFields.mockImplementation(async (body: object) => ({
    ...state,
    ...body,
  }));
  fireEvent.click(box('Category'));
  await waitFor(() => expect(h.refresh).toHaveBeenCalled());
  expect(h.api.setProtectedFields).toHaveBeenCalledWith({
    dueDate: false,
    names: ['priority', 'Old column', 'Category'],
  });
  expect(box('Category').checked).toBe(true);
  expect(box('due-date').checked).toBe(false);
});

test('keeps the old state when saving fails, and can load again', async () => {
  h.api.getProtectedFields.mockRejectedValueOnce(new Error('down'));
  render(<ProtectedFieldsSetting />);
  expect((await screen.findByRole('alert')).textContent).toContain('down');
  h.api.getProtectedFields.mockResolvedValue({
    dueDate: true,
    names: [],
    available: [],
  });
  fireEvent.click(screen.getByText('retry'));
  await screen.findByLabelText('due-date');
  h.api.setProtectedFields.mockRejectedValue(new Error('no'));
  fireEvent.click(box('due-date'));
  await waitFor(() => expect(h.notify.error).toHaveBeenCalled());
  expect(box('due-date').checked).toBe(true);
});
