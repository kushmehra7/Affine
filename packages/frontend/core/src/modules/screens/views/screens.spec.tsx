/**
 * @vitest-environment happy-dom
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen as page,
  waitFor,
} from '@testing-library/react';
import { LiveData } from '@toeverything/infra';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const h = vi.hoisted(() => ({ notify: { error: vi.fn() } }));
vi.mock('@affine/component', () => ({
  Button: ({ children, onClick, disabled }: any) => (
    <button onClick={onClick} disabled={disabled}>
      {children}
    </button>
  ),
  IconButton: ({ children, onClick, 'aria-label': label }: any) => (
    <button aria-label={label} onClick={onClick}>
      {children}
    </button>
  ),
  Input: ({
    onChange,
    onEnter: _e,
    autoSelect: _s,
    preFix: _p,
    ...props
  }: any) => <input {...props} onChange={e => onChange(e.target.value)} />,
  Modal: ({ title, children }: any) => (
    <div role="dialog" aria-label={title}>
      {children}
    </div>
  ),
  Skeleton: () => <div data-testid="skeleton" />,
  notify: h.notify,
}));
vi.mock('@affine/core/modules/team-service', () => ({
  useTeamErrorText: () => (error: Error) => error.message,
}));
vi.mock('@affine/i18n', () => ({
  i18nTime: (at: string) => at,
  useI18n: () =>
    new Proxy(
      {},
      {
        get: (_target, key: string) => (args?: object) =>
          [
            key.replace('com.affine.screens.', ''),
            ...Object.values(args ?? {}),
          ].join(' '),
      }
    ),
}));

import { ScreenPicker } from './picker';
import { ScreenViewer } from './viewer';

const info = (key: string, area: string, image = key) => ({
  product: 'mobile',
  key,
  area,
  title: `Title ${key}`,
  image,
  width: 360,
  height: 800,
  changedAt: '',
});
const picked = (key: string, pins: any[] = [], image = key) => ({
  id: `id-${key}`,
  product: 'mobile',
  key,
  area: 'Orders',
  title: `Title ${key}`,
  image,
  width: 360,
  height: 800,
  pins,
});
const list = {
  sets: [{ product: 'mobile', commit: null, takenAt: 'last night' }],
  screens: [
    info('done', 'Orders'),
    info('fail', 'Orders'),
    info('bank', 'Bank'),
  ],
  canRename: false,
};

let service: any;
beforeEach(() => {
  service = {
    list$: new LiveData<any>(list),
    load: vi.fn(async () => list),
    keep: vi.fn(async () => ({ kept: true })),
    rename: vi.fn(async () => {}),
    imageUrl: (hash: string) => `/img/${hash}`,
  };
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('the picker', () => {
  const open = (value: any[] = []) => {
    const props = { onChange: vi.fn(), onClose: vi.fn() };
    render(<ScreenPicker service={service} value={value} {...props} />);
    return props;
  };
  const tile = (key: string) =>
    page.queryByRole('button', { name: `Title ${key}` });

  test('finds by words in any order, and by area', () => {
    open();
    fireEvent.change(page.getByLabelText('search'), {
      target: { value: 'FAIL orders' },
    });
    expect(tile('fail')).toBeTruthy();
    expect(tile('done')).toBeNull();
    fireEvent.change(page.getByLabelText('search'), { target: { value: '' } });
    fireEvent.click(page.getByRole('button', { name: /^Bank/ }));
    expect(tile('bank')).toBeTruthy();
    expect(tile('fail')).toBeNull();
  });

  test('keeps the pictures before they go on the card', async () => {
    const old = picked('done', [{ id: 'p', x: 0, y: 0, note: '' }]);
    const { onChange, onClose } = open([old]);
    fireEvent.click(tile('bank')!);
    fireEvent.click(page.getByText('done'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(service.keep).toHaveBeenCalledWith(['bank']);
    expect(onChange.mock.calls[0][0]).toMatchObject([
      old,
      { key: 'bank', area: 'Bank', image: 'bank', pins: [] },
    ]);
  });

  test('stays open when that fails', async () => {
    service.keep.mockRejectedValue(new Error('gone'));
    const { onChange, onClose } = open();
    fireEvent.click(tile('bank')!);
    fireEvent.click(page.getByText('done'));
    await waitFor(() => expect(h.notify.error).toHaveBeenCalled());
    expect(onChange).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(tile('bank')!.getAttribute('aria-pressed')).toBe('true');
  });

  test('warns before pins are lost', () => {
    open([picked('done', [{ id: 'p', x: 0, y: 0, note: '' }])]);
    fireEvent.click(tile('done')!);
    expect(page.getByRole('status').textContent).toContain('pins-go-too');
  });

  test('says so when the service does not answer', async () => {
    service.list$.setValue(null);
    service.load.mockRejectedValue(new Error('no answer'));
    open();
    expect((await page.findByRole('alert')).textContent).toContain('no answer');
  });
});

describe('the viewer', () => {
  const open = (value: any, readonly = false) => {
    const props = { onChange: vi.fn(), onRemove: vi.fn(), onClose: vi.fn() };
    const view = render(
      <ScreenViewer
        service={service}
        screen={value}
        readonly={readonly}
        {...props}
      />
    );
    return { ...props, ...view };
  };

  test('puts a pin where somebody clicks, and writes once at the end', () => {
    const { onChange, unmount } = open(picked('done'));
    const area = page.getByLabelText('add-pin');
    area.getBoundingClientRect = () =>
      ({ left: 100, top: 50, width: 200, height: 400 }) as DOMRect;
    fireEvent.click(area, { clientX: 150, clientY: 250, detail: 1 });
    expect(document.activeElement).toBe(page.getByLabelText('pin-label 1'));
    fireEvent.change(page.getByLabelText('pin-label 1'), {
      target: { value: 'Bigger' },
    });
    expect(onChange).not.toHaveBeenCalled();
    unmount();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0].pins).toMatchObject([
      { x: 0.25, y: 0.5, note: 'Bigger' },
    ]);
  });

  test('writes nothing when nothing changed or the screen was removed', () => {
    const first = open(picked('done'));
    first.unmount();
    expect(first.onChange).not.toHaveBeenCalled();
    const second = open(picked('done'));
    fireEvent.click(page.getByLabelText('add-pin'));
    fireEvent.click(page.getByText('remove'));
    second.unmount();
    expect(second.onRemove).toHaveBeenCalled();
    expect(second.onChange).not.toHaveBeenCalled();
  });

  test('shows today next to an older picture, and can switch to it', async () => {
    const { onChange, unmount } = open(picked('done', [], 'older'));
    const images = () =>
      page.getAllByRole('img').map(image => image.getAttribute('src'));
    expect(images()).toEqual(['/img/older', '/img/done']);
    await act(async () => fireEvent.click(page.getByText('use-today')));
    expect(service.keep).toHaveBeenCalledWith(['done']);
    expect(images()).toEqual(['/img/done']);
    unmount();
    expect(onChange.mock.calls[0][0].image).toBe('done');
  });

  test('says when a screen is gone, and only shows to readers', () => {
    open(picked('away', [{ id: 'p', x: 0, y: 0, note: 'Why' }]), true);
    expect(page.getByText('gone')).toBeTruthy();
    expect(page.getByText('Why')).toBeTruthy();
    expect(page.queryByLabelText('add-pin')).toBeNull();
    expect(page.queryByText('remove')).toBeNull();
  });
});
