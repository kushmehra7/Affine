import { Framework, LiveData } from '@toeverything/infra';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { TeamServiceError } from '../team-service/error';

const h = vi.hoisted(() => ({
  notify: { success: vi.fn(), error: vi.fn() },
}));
vi.mock('@affine/component', () => ({
  notify: h.notify,
  uniReactRoot: { createUniComponent: vi.fn() },
}));
vi.mock('./views/panel', () => ({ CardActivityPanel: () => null }));
vi.mock('../team-service', async () => await import('../team-service/error'));
vi.mock('@affine/i18n', () => ({
  I18n: new Proxy(
    {},
    {
      get: (_, key) => (values?: object) =>
        [String(key), ...Object.values(values ?? {})].join('|'),
    }
  ),
}));

import { createCardActivityProvider } from './provider';
import { findDueColumn, isProtected } from './rules';
import { CardActivityService } from './services/card-activity';

const column = (name: string, type = 'date') => ({ id: name, name, type });
const deadline = column('DeadLine');
const columns = [column('Status', 'select'), column('Start'), deadline];
const field = {
  docId: 'd',
  boardId: 'b',
  cardId: 'c',
  creatorId: 'ann' as string | undefined,
  column: deadline,
  columns,
};
const pending = {
  id: 'r1',
  state: 'pending',
  field: 'DeadLine',
  deciderIds: ['ann'],
  canDecide: false,
};
const flush = () => vi.advanceTimersByTimeAsync(0);

function setup(changes: object = {}) {
  const me = {
    userId: 'bob',
    isOwner: false,
    isServiceAdmin: false,
    protectedFields: { dueDate: true, names: ['Priority'] },
    ...changes,
  };
  const api = {
    requestFieldChange: vi.fn().mockResolvedValue(pending),
    decideFieldRequest: vi
      .fn()
      .mockResolvedValue({ ...pending, state: 'approved' }),
    cancelFieldRequest: vi.fn(),
    getCardActivity: vi
      .fn()
      .mockResolvedValue({ people: [{ id: 'ann', name: 'Ann' }] }),
  };
  const team = {
    status$: new LiveData('ready'),
    me$: new LiveData<object | null>(me),
    refresh: vi.fn(),
    api,
  };
  const framework = new Framework();
  framework.service(
    CardActivityService,
    () => new CardActivityService(team as never)
  );
  const service = framework.provider().get(CardActivityService);
  return {
    api,
    team,
    service,
    provider: createCardActivityProvider(service),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('which fields are protected', () => {
  test.each([
    [['Start', 'DeadLine'], 'DeadLine'],
    [['Start', 'Due on'], 'Due on'],
    [['Due date', 'DEAD_LINE'], 'Due date'],
    [['Date'], 'Date'],
    [['Date', 'Start'], undefined],
    [['Residue'], undefined],
  ])('of the dates %j, %s is the due date', (names, due) => {
    expect(findDueColumn(names.map(name => column(name)))?.name).toBe(due);
  });

  test('a column of another type is never the due date', () => {
    expect(findDueColumn([column('Due', 'rich-text')])).toBeUndefined();
  });

  test('names count in any case, except for text and files', () => {
    const fields = { dueDate: false, names: [' priority ', 'Notes'] };
    expect(isProtected(fields, column('Priority', 'select'), columns)).toBe(
      true
    );
    expect(isProtected(fields, deadline, columns)).toBe(false);
    expect(isProtected(fields, column('Notes', 'rich-text'), columns)).toBe(
      false
    );
    expect(isProtected(fields, column('Notes', 'attachment'), columns)).toBe(
      false
    );
  });
});

describe('changing a field', () => {
  test('the creator changes it directly', () => {
    const { api, provider } = setup({ userId: 'ann' });
    expect(provider.isLocked(field)).toBe(false);
    expect(provider.intercept({ ...field, value: 5 })).toBe(false);
    expect(api.requestFieldChange).not.toHaveBeenCalled();
  });

  test('somebody else sends a request, also the owner', async () => {
    const { api, provider, team } = setup({ isOwner: true });
    expect(provider.isLocked(field)).toBe(true);
    expect(provider.intercept({ ...field, value: undefined })).toBe(true);
    await flush();
    expect(api.requestFieldChange).toHaveBeenCalledWith(
      { docId: 'd', cardId: 'c' },
      { columnId: 'DeadLine', value: null }
    );
    expect(api.decideFieldRequest).not.toHaveBeenCalled();
    expect(team.refresh).toHaveBeenCalled();
    expect(h.notify.success.mock.calls[0][0].title).toBe(
      'com.affine.card-activity.request.sent-to|Ann'
    );
  });

  test('without a known creator, admins change it directly', () => {
    const unknown = { ...field, creatorId: undefined };
    expect(setup().provider.isLocked(unknown)).toBe(true);
    expect(setup({ isServiceAdmin: true }).provider.isLocked(unknown)).toBe(
      false
    );
  });

  test('an admin whose creator has left needs no second step', async () => {
    const { api, provider } = setup({ isServiceAdmin: true });
    api.requestFieldChange.mockResolvedValue({ ...pending, canDecide: true });
    expect(provider.intercept({ ...field, value: 5 })).toBe(true);
    await flush();
    expect(api.decideFieldRequest).toHaveBeenCalledWith('r1', {
      approve: true,
    });
    expect(h.notify.success).not.toHaveBeenCalled();
    expect(provider.isLocked(field)).toBe(false);
  });

  test('nothing is blocked while the rules are unknown', () => {
    const old = setup({ protectedFields: undefined });
    expect(old.provider.intercept({ ...field, value: 5 })).toBe(false);
    const { provider, team } = setup();
    team.me$.setValue(null);
    expect(provider.intercept({ ...field, value: 5 })).toBe(false);
  });

  test.each([
    [new TeamServiceError('refused', 'No such card', 404), 'No such card'],
    [
      new TeamServiceError('unavailable', 'down'),
      'com.affine.team-service.unavailable.message',
    ],
  ])('a failed request is reported and not written', async (error, message) => {
    const { api, provider } = setup();
    api.requestFieldChange.mockRejectedValue(error);
    expect(provider.intercept({ ...field, value: 5 })).toBe(true);
    await flush();
    expect(h.notify.error.mock.calls[0][0].message).toBe(message);
  });

  test('open lists refresh some seconds after an edit', async () => {
    const { provider, service } = setup({ userId: 'ann' });
    provider.intercept({ ...field, value: 5 });
    expect(service.revision$.value).toBe(0);
    await vi.advanceTimersByTimeAsync(8_000);
    expect(service.revision$.value).toBe(1);
  });

  test('is available only while the service answers', () => {
    const { provider, team } = setup();
    expect(provider.available$.value).toBe(true);
    team.status$.setValue('unavailable');
    expect(provider.available$.value).toBe(false);
  });
});
