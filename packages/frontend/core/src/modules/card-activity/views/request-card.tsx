import { Button, Input, notify } from '@affine/component';
import {
  type FieldRequest,
  useTeamErrorText,
} from '@affine/core/modules/team-service';
import { useI18n } from '@affine/i18n';
import { type ReactNode, useState } from 'react';

import type { CardActivityService } from '../services/card-activity';
import * as styles from './panel.css';

export const ValueChange = ({
  from,
  to,
}: {
  from: string | null;
  to: string | null;
}) => {
  const t = useI18n();
  const empty = t['com.affine.card-activity.empty-value']();
  return (
    <span className={styles.values}>
      <span className={styles.oldValue}>{from || empty}</span>
      <span aria-hidden="true">→</span>
      <span className={styles.visuallyHidden}>
        {t['com.affine.card-activity.changed-to']()}
      </span>
      <span className={styles.newValue}>{to || empty}</span>
    </span>
  );
};

/** A pending request, with the buttons this person may use. */
export const RequestCard = ({
  service,
  request,
  nameOf,
  title,
}: {
  service: CardActivityService;
  request: FieldRequest;
  nameOf?: (id: string) => string;
  title?: ReactNode;
}) => {
  const t = useI18n();
  const errorText = useTeamErrorText();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const run = (action: () => Promise<void>) => {
    setBusy(true);
    action()
      .catch(error =>
        notify.error({
          title: t['com.affine.card-activity.request.action-error'](),
          message: errorText(error),
        })
      )
      .finally(() => setBusy(false));
  };

  return (
    <section
      className={styles.request}
      aria-label={`${t['com.affine.card-activity.request.title']()}: ${request.field}`}
    >
      {title}
      <div className={styles.requestField}>
        <strong>{request.field}</strong>{' '}
        <ValueChange from={request.from} to={request.to} />
      </div>
      {nameOf ? (
        <div className={styles.secondary}>
          {t['com.affine.card-activity.request.by']({
            name: nameOf(request.requestedBy),
          })}
          {!request.canDecide && request.deciderIds.length
            ? ` · ${t['com.affine.card-activity.request.waiting']({
                name: request.deciderIds.map(nameOf).join(', '),
              })}`
            : null}
        </div>
      ) : null}
      {request.reason ? (
        <div className={styles.body}>{request.reason}</div>
      ) : null}
      {request.canDecide ? (
        <>
          <Input
            aria-label={t['com.affine.card-activity.request.reason']()}
            placeholder={t['com.affine.card-activity.request.reason']()}
            maxLength={500}
            value={reason}
            disabled={busy}
            onChange={setReason}
            onKeyDown={event => event.stopPropagation()}
          />
          <div className={styles.requestActions}>
            <Button
              variant="primary"
              disabled={busy}
              onClick={() =>
                run(() => service.decide(request.id, true, reason))
              }
            >
              {t['com.affine.card-activity.request.approve']()}
            </Button>
            <Button
              disabled={busy}
              onClick={() =>
                run(() => service.decide(request.id, false, reason))
              }
            >
              {t['com.affine.card-activity.request.reject']()}
            </Button>
          </div>
        </>
      ) : null}
      {request.canCancel ? (
        <div className={styles.requestActions}>
          <Button
            disabled={busy}
            onClick={() => run(() => service.cancel(request.id))}
          >
            {t['com.affine.card-activity.request.cancel']()}
          </Button>
        </div>
      ) : null}
    </section>
  );
};
