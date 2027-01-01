import { getScrollContainer } from '@blocksuite/affine-shared/utils';

/** Scrolling starts this close to an edge, and is fastest at the edge itself. */
const EDGE = 64;
const MAX_STEP = 18;

/** How far to scroll in one frame for a pointer at `at` between two edges. */
export const edgeStep = (at: number, start: number, end: number): number => {
  const edge = Math.min(EDGE, (end - start) / 4);
  if (edge <= 0) return 0;
  const toStart = start + edge - at;
  const toEnd = at - (end - edge);
  if (toStart > 0) return -Math.ceil(Math.min(1, toStart / edge) * MAX_STEP);
  if (toEnd > 0) return Math.ceil(Math.min(1, toEnd / edge) * MAX_STEP);
  return 0;
};

/**
 * Scrolls what is around `element` while something is dragged near an edge:
 * `sideways` to the left and right, the page itself up and down.
 */
export const scrollNearEdges = (
  element: HTMLElement,
  sideways: HTMLElement | undefined,
  point: () => { x: number; y: number }
): (() => void) => {
  const page = getScrollContainer(element);
  const start = point();
  let moved = false;
  let frame = 0;
  const tick = () => {
    frame = requestAnimationFrame(tick);
    const { x, y } = point();
    // A card that is picked up at an edge does not scroll away by itself.
    moved ||= Math.hypot(x - start.x, y - start.y) > 12;
    if (!moved) return;
    if (sideways) {
      const rect = sideways.getBoundingClientRect();
      sideways.scrollLeft += edgeStep(
        x,
        Math.max(0, rect.left),
        Math.min(window.innerWidth, rect.right)
      );
    }
    const rect = page.getBoundingClientRect();
    page.scrollTop += edgeStep(
      y,
      Math.max(0, rect.top),
      Math.min(window.innerHeight, rect.bottom)
    );
  };
  frame = requestAnimationFrame(tick);
  return () => cancelAnimationFrame(frame);
};
