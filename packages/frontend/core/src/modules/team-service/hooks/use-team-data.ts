import { useCallback, useEffect, useState } from 'react';

/**
 * Loads once and again only when asked to, so a service that is down is not
 * asked in a loop. `load` must be stable (`useCallback`).
 */
export function useTeamData<T>(load: (signal: AbortSignal) => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setError(null);
    load(signal).then(
      value => {
        if (!signal.aborted) setData(value);
      },
      error => {
        if (!signal.aborted) setError(error);
      }
    );
    return () => controller.abort();
  }, [attempt, load]);

  const reload = useCallback(() => setAttempt(value => value + 1), []);
  return { data, error, setData, reload };
}
