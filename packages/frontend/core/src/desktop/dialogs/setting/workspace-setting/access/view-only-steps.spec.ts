import { afterEach, expect, test, vi } from 'vitest';

vi.mock('@affine/core/modules/team-service', async () =>
  vi.importActual('../../../../../modules/team-service/error')
);

import { TeamServiceError } from '../../../../../modules/team-service/error';
import { runViewOnlySteps } from './view-only-steps';

const result = (next: string | null, remaining: number) => ({
  changed: 2,
  alreadyDone: 1,
  ownDocs: ['own'],
  failed: [{ docId: 'f', reason: 'x' }],
  remaining,
  next,
});
const busy = new TeamServiceError('refused', 'Slow', 429, 'X', 30);

afterEach(() => vi.useRealTimers());

test('goes on with `next` until it is null and adds up the steps', async () => {
  const step = vi
    .fn()
    .mockResolvedValueOnce(result('d200', 200))
    .mockResolvedValueOnce(result('d400', 10))
    .mockResolvedValueOnce(result(null, 0));
  const progress = vi.fn();
  await runViewOnlySteps(step, new AbortController().signal, progress);
  expect(step.mock.calls).toEqual([[null], ['d200'], ['d400']]);
  expect(progress).toHaveBeenLastCalledWith({
    changed: 6,
    already: 3,
    ownDocs: 3,
    failed: 3,
    remaining: 0,
  });
});

test('waits when it is too fast and repeats the same step', async () => {
  vi.useFakeTimers();
  const step = vi
    .fn()
    .mockResolvedValueOnce(result('d200', 5))
    .mockRejectedValueOnce(busy)
    .mockResolvedValueOnce(result(null, 0));
  const run = runViewOnlySteps(step, new AbortController().signal, vi.fn());
  await vi.advanceTimersByTimeAsync(29_000);
  expect(step).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(2_000);
  await run;
  expect(step.mock.calls).toEqual([[null], ['d200'], ['d200']]);
});

test('stops on other problems, when cancelled and without progress', async () => {
  const { signal } = new AbortController();
  const down = new TeamServiceError('unavailable', 'down');
  await expect(
    runViewOnlySteps(vi.fn().mockRejectedValue(down), signal, vi.fn())
  ).rejects.toBe(down);

  const stuck = vi.fn().mockResolvedValue(result('same', 5));
  await runViewOnlySteps(stuck, signal, vi.fn());
  expect(stuck).toHaveBeenCalledTimes(2);

  const controller = new AbortController();
  const run = runViewOnlySteps(
    vi.fn().mockRejectedValue(busy),
    controller.signal,
    vi.fn()
  );
  setTimeout(() => controller.abort(new Error('closed')), 5);
  await expect(run).rejects.toThrow('closed');
});
