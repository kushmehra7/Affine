import { notify, uniReactRoot } from '@affine/component';
import { I18n } from '@affine/i18n';
import type {
  CardActivityProvider,
  CardRef,
} from '@blocksuite/affine/blocks/database';
import { createSignalFromObservable } from '@blocksuite/affine/shared/utils';

import { TeamServiceError } from '../team-service';
import type { CardActivityService, CardField } from './services/card-activity';
import { CardActivityPanel } from './views/panel';

async function sendRequest(
  service: CardActivityService,
  field: CardField,
  value: unknown
) {
  try {
    const request = await service.request(field, value);
    // Approved at once: the new value arrives with the next sync.
    if (request.state !== 'pending') return;
    const names = await service.namesOf(field, request.deciderIds);
    notify.success({
      title: names.length
        ? I18n['com.affine.card-activity.request.sent-to']({
            name: names.join(', '),
          })
        : I18n['com.affine.card-activity.request.sent'](),
      message: I18n['com.affine.card-activity.request.sent.message']({
        field: request.field,
      }),
    });
  } catch (error) {
    notify.error({
      title: I18n['com.affine.card-activity.request.error'](),
      message:
        error instanceof TeamServiceError && error.problem === 'refused'
          ? error.message
          : I18n['com.affine.team-service.unavailable.message'](),
    });
  }
}

export const createCardActivityProvider = (
  service: CardActivityService
): CardActivityProvider => {
  const Panel = (card: CardRef) => (
    <CardActivityPanel service={service} {...card} />
  );
  return {
    available$: createSignalFromObservable(service.available$, false).signal,
    panel: uniReactRoot.createUniComponent(Panel),
    isLocked: change => service.isLocked(change),
    intercept: ({ value, ...field }) => {
      if (!service.isLocked(field)) {
        service.edited();
        return false;
      }
      sendRequest(service, field, value).catch(console.error);
      return true;
    },
  };
};
