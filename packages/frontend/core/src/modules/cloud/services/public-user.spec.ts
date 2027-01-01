import { Framework } from '@toeverything/infra';
import { afterEach, expect, test, vi } from 'vitest';

import { PublicUserStore } from '../stores/public-user';
import { PublicUserService } from './public-user';

afterEach(() => vi.useRealTimers());

test('asks for a person once, and again after five minutes', async () => {
  vi.useFakeTimers();
  const getPublicUserById = vi.fn(async (id: string) => ({
    id,
    name: 'Ada',
    avatarUrl: null,
  }));
  const framework = new Framework();
  framework
    .service(PublicUserService, [PublicUserStore])
    .store(PublicUserStore, {
      getPublicUserById,
    } as unknown as PublicUserStore);
  const service = framework.provider().get(PublicUserService);
  const ask = async () => {
    service.revalidate('u1');
    await vi.advanceTimersByTimeAsync(10);
  };

  for (let i = 0; i < 5; i++) await ask();
  expect(getPublicUserById).toHaveBeenCalledTimes(1);
  expect(service.publicUser$('u1').value).toMatchObject({ name: 'Ada' });

  await vi.advanceTimersByTimeAsync(5 * 60_000);
  await ask();
  expect(getPublicUserById).toHaveBeenCalledTimes(2);
});
