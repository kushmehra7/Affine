import { signal } from '@preact/signals-core';

/**
 * The browser sends a click when the button is let go over the element it was
 * pressed on. After a drag nobody meant that click.
 */
export const ignoreClickOfDrag = () => {
  const events = new AbortController();
  const options = { capture: true, signal: events.signal };
  const stop = (evt: Event) => {
    evt.preventDefault();
    evt.stopPropagation();
  };
  window.addEventListener(
    'pointerup',
    () => {
      window.addEventListener('click', stop, options);
      setTimeout(() => events.abort(), 50);
    },
    options
  );
  window.addEventListener('pointerdown', () => events.abort(), options);
};

export const startDrag = <
  T extends Record<string, unknown> | void,
  P = {
    x: number;
  },
>(
  evt: MouseEvent,
  ops: {
    transform?: (evt: MouseEvent) => P;
    onDrag: (p: P) => T;
    onMove: (p: P) => T;
    onDrop: (result: T) => void;
    onClear: () => void;
    cursor?: string;
  }
) => {
  const oldCursor = document.body.style.cursor;
  document.body.style.cursor = ops.cursor ?? 'grab';
  const mousePosition = signal<{ x: number; y: number }>({
    x: evt.clientX,
    y: evt.clientY,
  });
  const transform = ops?.transform ?? (e => e as P);
  const param = transform(evt);
  const result = {
    data: ops.onDrag(param),
    last: param,
    mousePosition,
    move: (p: P) => {
      result.data = ops.onMove(p);
    },
  };
  const clear = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', clear);
    window.removeEventListener('scroll', scrolled, true);
    window.removeEventListener('keydown', keydown, true);
    document.body.style.cursor = oldCursor;
    ops.onClear();
  };
  const keydown = (evt: KeyboardEvent) => {
    if (evt.key === 'Escape') {
      evt.stopPropagation();
      clear();
    }
  };
  // The page moved under a pointer that stands still.
  const scrolled = () => result.move(result.last);
  const move = (evt: PointerEvent) => {
    // The button was let go outside of the window.
    if (evt.pointerType === 'mouse' && evt.buttons === 0) {
      clear();
      return;
    }
    evt.preventDefault();
    mousePosition.value = {
      x: evt.clientX,
      y: evt.clientY,
    };
    const p = transform(evt);
    result.last = p;
    result.data = ops.onMove(p);
  };
  const up = () => {
    try {
      ops.onDrop(result.data);
    } finally {
      clear();
    }
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', clear);
  window.addEventListener('scroll', scrolled, true);
  // Before the editor, which keeps Escape for itself.
  window.addEventListener('keydown', keydown, true);

  return result;
};
