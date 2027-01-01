import type { CardActivity, CardItem } from '@affine/core/modules/team-service';
import { useLiveData } from '@toeverything/infra';
import { useCallback, useEffect, useRef, useState } from 'react';

import type { Card, CardActivityService } from '../services/card-activity';

const REFRESH_EVERY = 15_000;

export const itemKey = (item: CardItem) =>
  `${item.type}:${item.id}${item.type === 'request' ? `:${item.event}` : ''}`;

/** Puts a new first page on top of the older pages that were loaded. */
export function mergeFirstPage(
  old: CardActivity | null,
  first: CardActivity
): CardActivity {
  if (!old?.items.length || first.next === null) return first;
  const fresh = new Set(first.items.map(itemKey));
  let last = -1;
  old.items.forEach((item, index) => {
    if (fresh.has(itemKey(item))) last = index;
  });
  // Nothing in common: there may be a gap, so start over.
  if (last < 0) return first;
  const older = old.items.slice(last + 1);
  if (!older.length) return first;
  const people = new Map(
    [...old.people, ...first.people].map(person => [person.id, person])
  );
  return {
    ...first,
    people: [...people.values()],
    items: [...first.items, ...older],
    next: old.next,
  };
}

export function useCardActivity(
  service: CardActivityService,
  { docId, cardId }: Card
) {
  const revision = useLiveData(service.revision$);
  const [data, setData] = useState<CardActivity | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const alive = useRef(true);
  const { api } = service.team;

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    let request: AbortController | undefined;
    const load = () => {
      request?.abort();
      const current = new AbortController();
      request = current;
      api.getCardActivity({ docId, cardId }, null, current.signal).then(
        first => {
          if (current.signal.aborted) return;
          setData(old => mergeFirstPage(old, first));
          setError(null);
        },
        error => {
          // What was loaded stays, and so does an unsent comment.
          if (!current.signal.aborted) setError(error);
        }
      );
    };
    const loadIfSeen = () => {
      if (document.visibilityState !== 'hidden') load();
    };
    load();
    const timer = setInterval(loadIfSeen, REFRESH_EVERY);
    document.addEventListener('visibilitychange', loadIfSeen);
    return () => {
      request?.abort();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', loadIfSeen);
    };
  }, [api, attempt, cardId, docId, revision]);

  const reload = useCallback(() => setAttempt(value => value + 1), []);

  const next = data?.next ?? null;
  const loadMore = useCallback(async () => {
    if (!next) return;
    setLoadingMore(true);
    try {
      const page = await api.getCardActivity({ docId, cardId }, next);
      if (!alive.current) return;
      setData(old => {
        // The list was replaced in the meantime.
        if (!old || old.next !== next) return old;
        const known = new Set(old.items.map(itemKey));
        const people = new Map(
          [...page.people, ...old.people].map(person => [person.id, person])
        );
        return {
          ...old,
          people: [...people.values()],
          items: [
            ...old.items,
            ...page.items.filter(item => !known.has(itemKey(item))),
          ],
          next: page.next,
        };
      });
    } catch (error) {
      if (alive.current) setError(error);
    } finally {
      if (alive.current) setLoadingMore(false);
    }
  }, [api, cardId, docId, next]);

  return { data, error, reload, loadMore, loadingMore };
}
