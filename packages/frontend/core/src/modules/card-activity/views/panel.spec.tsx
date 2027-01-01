/**
 * @vitest-environment happy-dom
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { LiveData } from '@toeverything/infra';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const h = vi.hoisted(() => ({
  notify: { success: vi.fn(), error: vi.fn() },
  service: null as any,
}));
vi.mock('@affine/component', () => ({
  Button: ({ children, onClick, disabled }: any) => (
    <button onClick={onClick} disabled={disabled}>
      {children}
    </button>
  ),
  Input: ({ onChange, ...props }: any) => (
    <input {...props} onChange={e => onChange(e.target.value)} />
  ),
  Modal: ({ open, title, children }: any) =>
    open ? (
      <div role="dialog" aria-label={title}>
        {children}
      </div>
    ) : null,
  Skeleton: () => <div data-testid="skeleton" />,
  Tabs: {
    Root: ({ children, onValueChange }: any) => (
      <div onClick={(e: any) => onValueChange(e.target.dataset.value)}>
        {children}
      </div>
    ),
    List: ({ children }: any) => <div role="tablist">{children}</div>,
    Trigger: ({ children, value }: any) => (
      <button role="tab" data-value={value}>
        {children}
      </button>
    ),
  },
  notify: h.notify,
  useConfirmModal: () => ({
    openConfirmModal: ({ onConfirm }: any) => onConfirm(),
  }),
}));
vi.mock('@affine/core/modules/team-service', () => ({
  useTeamErrorText: () => (error: Error) => error.message,
}));
vi.mock('@affine/core/modules/workbench', () => ({
  WorkbenchLink: ({ children, to, onClick }: any) => (
    <a href={to} onClick={onClick}>
      {children}
    </a>
  ),
}));
vi.mock('@affine/core/modules/app-sidebar/views', () => ({
  MenuItem: ({ children, postfix, onClick, 'aria-label': label }: any) => (
    <button aria-label={label} onClick={onClick}>
      {children}
      {postfix}
    </button>
  ),
}));
vi.mock('@affine/i18n', () => ({
  i18nTime: (time: string) => time,
  useI18n: () =>
    new Proxy(
      {},
      {
        get: (_, key) => (values?: object) =>
          [
            String(key).replace('com.affine.card-activity.', ''),
            ...Object.values(values ?? {}),
          ].join('|'),
      }
    ),
}));
vi.mock('@toeverything/infra', async importOriginal => ({
  ...(await importOriginal<object>()),
  useService: () => h.service,
}));
vi.mock('./panel.css', () => new Proxy({}, { get: () => '', has: () => true }));

import { ApprovalsButton } from './approvals-button';
import { mentionedIn, mentionQuery } from './comment-box';
import { CardActivityPanel } from './panel';
import { mergeFirstPage } from './use-card-activity';

const people = [
  { id: 'ann', name: 'Ann' },
  { id: 'lee', name: 'Ann Lee' },
  { id: 'bob', name: 'Bob' },
];
const comment = (id: string, changes: object = {}) => ({
  type: 'comment',
  id,
  at: '2026-12-31T10:00:00Z',
  authorId: 'bob',
  body: `text ${id}`,
  mentions: [],
  editedAt: null,
  deletedAt: null,
  canEdit: false,
  canDelete: false,
  ...changes,
});
const change = {
  type: 'change',
  id: '7',
  at: '2026-12-31T09:00:00Z',
  actorIds: ['ann', 'bob'],
  kind: 'changed',
  changes: [{ field: 'Status', from: 'To do', to: null }],
};
const request = {
  id: 'r1',
  docId: 'd',
  cardId: 'c',
  boardId: 'b',
  cardTitle: 'Fix it',
  columnId: 'x',
  field: 'DeadLine',
  from: '2027-01-01',
  to: '2027-02-01',
  requestedBy: 'bob',
  requestedAt: '2026-12-31T09:00:00Z',
  reason: null,
  state: 'pending',
  deciderIds: ['ann'],
  canDecide: true,
  canCancel: false,
};
const activity = (changes: object = {}): any => ({
  creatorId: 'ann',
  canComment: true,
  people,
  requests: [],
  items: [comment('1'), change],
  next: null,
  ...changes,
});

const api = {
  getCardActivity: vi.fn(),
  addCardComment: vi.fn(),
  editCardComment: vi.fn(),
  deleteCardComment: vi.fn(),
  getFieldRequests: vi.fn(),
};
let service: any;
const box = () =>
  screen.getByRole<HTMLTextAreaElement>('combobox', {
    name: 'comment.placeholder',
  });
const type = (text: string) =>
  fireEvent.change(box(), {
    target: { value: text, selectionStart: text.length },
  });
const open = async (answer = activity()) => {
  api.getCardActivity.mockResolvedValue(answer);
  const view = render(
    <CardActivityPanel service={service} docId="d" cardId="c" />
  );
  await screen.findByRole('tablist');
  await waitFor(() => expect(screen.queryByTestId('skeleton')).toBeNull());
  return view;
};

beforeEach(() => {
  service = h.service = {
    available$: new LiveData(true),
    revision$: new LiveData(0),
    drafts: new Map(),
    changed: vi.fn(() =>
      service.revision$.setValue(service.revision$.value + 1)
    ),
    decide: vi.fn().mockResolvedValue(undefined),
    cancel: vi.fn().mockResolvedValue(undefined),
    team: {
      api,
      status$: new LiveData('ready'),
      me$: new LiveData({ protectedFields: { dueDate: true, names: [] } }),
    },
  };
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.resetAllMocks();
});

describe('the panel of a card', () => {
  test('shows comments and history, together and apart', async () => {
    await open();
    expect(screen.getByText('text 1')).toBeTruthy();
    expect(screen.getByText('Ann or Bob')).toBeTruthy();
    expect(screen.getByText('To do')).toBeTruthy();
    expect(screen.getByText('empty-value')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'tab.comments' }));
    expect(screen.queryByText('To do')).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'tab.history' }));
    expect(screen.queryByText('text 1')).toBeNull();
    expect(screen.getByText('To do')).toBeTruthy();
  });

  test('shows text as text', async () => {
    const { container } = await open(
      activity({ items: [comment('1', { body: '<img src=x>' })] })
    );
    expect(screen.getByText('<img src=x>')).toBeTruthy();
    expect(container.querySelector('img')).toBeNull();
  });

  test('sends a comment with a mention on Ctrl+Enter', async () => {
    api.addCardComment.mockResolvedValue(comment('2'));
    await open();
    type('Please look @le');
    expect(screen.getAllByRole('option').map(o => o.textContent)).toEqual([
      'Ann Lee',
    ]);
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(box().value).toBe('Please look @Ann Lee ');
    fireEvent.keyDown(box(), { key: 'Enter', ctrlKey: true });
    await waitFor(() => expect(box().value).toBe(''));
    expect(api.addCardComment).toHaveBeenCalledWith(
      { docId: 'd', cardId: 'c' },
      { body: 'Please look @Ann Lee', mentions: ['lee'] }
    );
    expect(api.getCardActivity).toHaveBeenCalledTimes(2);
  });

  test('keeps the text when sending fails or the card is closed', async () => {
    api.addCardComment.mockRejectedValue(new Error('down'));
    const { unmount } = await open();
    type('important');
    fireEvent.click(screen.getByRole('button', { name: 'comment.send' }));
    await waitFor(() => expect(h.notify.error).toHaveBeenCalled());
    expect(box().value).toBe('important');
    unmount();
    await open();
    expect(box().value).toBe('important');
  });

  test('keeps list and draft when a refresh fails', async () => {
    await open();
    type('draft');
    api.getCardActivity.mockRejectedValue(new Error('down'));
    await act(async () => service.changed());
    expect(await screen.findByRole('status')).toBeTruthy();
    expect(screen.getByText('text 1')).toBeTruthy();
    expect(box().value).toBe('draft');
  });

  test('only offers what the service allows', async () => {
    await open(activity({ canComment: false }));
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.getByText('comment.not-allowed')).toBeTruthy();
    expect(screen.queryByText('comment.edit')).toBeNull();
    expect(screen.queryByText('comment.delete')).toBeNull();
  });

  test('edits and deletes a comment', async () => {
    api.editCardComment.mockResolvedValue(comment('1'));
    api.deleteCardComment.mockResolvedValue(comment('1'));
    await open(
      activity({ items: [comment('1', { canEdit: true, canDelete: true })] })
    );
    fireEvent.click(screen.getByText('comment.edit'));
    const edit = screen.getByRole<HTMLTextAreaElement>('combobox', {
      name: 'comment.edit',
    });
    expect(edit.value).toBe('text 1');
    fireEvent.change(edit, { target: { value: 'better' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(api.editCardComment).toHaveBeenCalledWith('1', {
        body: 'better',
        mentions: [],
      })
    );
    fireEvent.click(await screen.findByText('comment.delete'));
    await waitFor(() =>
      expect(api.deleteCardComment).toHaveBeenCalledWith('1')
    );
  });

  test('approves with a reason, others only see who decides', async () => {
    await open(activity({ requests: [request] }));
    const card = within(
      screen.getByRole('region', { name: 'request.title: DeadLine' })
    );
    expect(card.getByText('2027-01-01')).toBeTruthy();
    fireEvent.change(card.getByLabelText('request.reason'), {
      target: { value: 'fine' },
    });
    fireEvent.click(card.getByText('request.approve'));
    await waitFor(() =>
      expect(service.decide).toHaveBeenCalledWith('r1', true, 'fine')
    );
    cleanup();
    await open(
      activity({
        requests: [{ ...request, canDecide: false, canCancel: true }],
      })
    );
    expect(screen.queryByText('request.approve')).toBeNull();
    expect(screen.getByText(/request.waiting\|Ann/)).toBeTruthy();
    fireEvent.click(screen.getByText('request.cancel'));
    await waitFor(() => expect(service.cancel).toHaveBeenCalledWith('r1'));
  });

  test('loads older entries', async () => {
    await open(activity({ next: 'n1' }));
    api.getCardActivity.mockResolvedValue(
      activity({ items: [comment('0')], next: null })
    );
    fireEvent.click(screen.getByText('load-more'));
    expect(await screen.findByText('text 0')).toBeTruthy();
    expect(screen.getByText('text 1')).toBeTruthy();
    expect(screen.queryByText('load-more')).toBeNull();
  });

  test('refreshes every 15 seconds', async () => {
    vi.useFakeTimers();
    api.getCardActivity.mockResolvedValue(activity());
    render(<CardActivityPanel service={service} docId="d" cardId="c" />);
    await act(() => vi.advanceTimersByTimeAsync(31_000));
    expect(api.getCardActivity).toHaveBeenCalledTimes(3);
  });

  test('says why there is nothing', async () => {
    await open(activity({ items: [] }));
    expect(screen.getByText('no-history')).toBeTruthy();
    cleanup();
    api.getCardActivity.mockRejectedValue(new Error('down'));
    render(<CardActivityPanel service={service} docId="d" cardId="c" />);
    expect((await screen.findByRole('alert')).textContent).toContain('down');
    cleanup();
    service.team.status$.setValue('absent');
    render(<CardActivityPanel service={service} docId="d" cardId="c" />);
    expect(screen.getByText('com.affine.team-service.absent')).toBeTruthy();
  });
});

describe('helpers', () => {
  test('finds the name that is being typed', () => {
    expect(mentionQuery('hi @An', 6)).toEqual({ query: 'An', start: 3 });
    expect(mentionQuery('hi @Ann Le', 10)?.query).toBe('Ann Le');
    expect(mentionQuery('a@b.example', 11)).toBeNull();
    expect(mentionQuery('hi @An', 2)).toBeNull();
  });

  test('a longer name does not count as the shorter one', () => {
    expect(mentionedIn('@Ann Lee', people)).toEqual(['lee']);
    expect(mentionedIn('@Ann Lee and @Ann', people)).toEqual(['lee', 'ann']);
  });

  test('a new first page keeps the older ones, unless there is a gap', () => {
    const list = (ids: string[], next: string | null) =>
      activity({ items: ids.map(id => comment(id)), next });
    const ids = (value: any) => value.items.map((item: any) => item.id);
    const old = list(['3', '2', '1'], 'older');
    const merged = mergeFirstPage(old, list(['4', '3'], 'x'));
    expect(ids(merged)).toEqual(['4', '3', '2', '1']);
    expect(merged.next).toBe('older');
    expect(ids(mergeFirstPage(old, list(['9', '8'], 'x')))).toEqual(['9', '8']);
  });
});

describe('approvals in the sidebar', () => {
  test('is hidden when there is nothing', async () => {
    api.getFieldRequests.mockResolvedValue({
      toDecide: [],
      own: [],
      people: [],
    });
    render(<ApprovalsButton />);
    await waitFor(() => expect(api.getFieldRequests).toHaveBeenCalled());
    expect(screen.queryByRole('button')).toBeNull();
  });

  test('counts and lists what waits for me and what I asked for', async () => {
    api.getFieldRequests.mockResolvedValue({
      toDecide: [request],
      own: [{ ...request, id: 'r2', cardTitle: 'Mine', canDecide: false }],
      people: [{ id: request.requestedBy, name: 'Mira Example' }],
    });
    render(<ApprovalsButton />);
    fireEvent.click(await screen.findByLabelText('approvals (1)'));
    expect(screen.getByText('Fix it').getAttribute('href')).toBe(
      '/d?blockIds=c'
    );
    expect(screen.getByText('Mine')).toBeTruthy();
    expect(
      screen.getAllByText(/request\.by.*Mira Example|Mira Example/).length
    ).toBeGreaterThan(0);
    expect(screen.getAllByText('request.approve')).toHaveLength(1);
  });

  test('asks nothing of an older service', () => {
    service.team.me$.setValue({});
    render(<ApprovalsButton />);
    expect(api.getFieldRequests).not.toHaveBeenCalled();
  });
});
