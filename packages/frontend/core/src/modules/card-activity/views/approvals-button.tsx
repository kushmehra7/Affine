import { Button, Modal } from '@affine/component';
import { MenuItem } from '@affine/core/modules/app-sidebar/views';
import type {
  FieldRequest,
  FieldRequests,
} from '@affine/core/modules/team-service';
import { WorkbenchLink } from '@affine/core/modules/workbench';
import { useI18n } from '@affine/i18n';
import { SingleSelectCheckSolidIcon } from '@blocksuite/icons/rc';
import { useLiveData, useService } from '@toeverything/infra';
import { useCallback, useEffect, useState } from 'react';

import { CardActivityService } from '../services/card-activity';
import * as styles from './panel.css';
import { RequestCard } from './request-card';

/** Shown only while there is something to decide or to wait for. */
export const ApprovalsButton = () => {
  const t = useI18n();
  const service = useService(CardActivityService);
  const available = useLiveData(service.available$);
  const revision = useLiveData(service.revision$);
  // Asked for once a minute, so this list is as new as that answer.
  const me = useLiveData(service.team.me$);
  const [requests, setRequests] = useState<FieldRequests | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const isOld = !me?.protectedFields;

  useEffect(() => {
    if (!available || isOld) return;
    const controller = new AbortController();
    service.team.api.getFieldRequests(controller.signal).then(
      value => {
        if (controller.signal.aborted) return;
        setRequests(value);
        setFailed(false);
      },
      () => {
        if (!controller.signal.aborted) setFailed(true);
      }
    );
    return () => controller.abort();
  }, [attempt, available, isOld, me, revision, service]);

  const close = useCallback(() => setOpen(false), []);
  const nameOf = (id: string) =>
    requests?.people.find(person => person.id === id)?.name ||
    t['com.affine.card-activity.unknown-person']();
  const count = requests?.toDecide.length ?? me?.requestsToDecide ?? 0;
  const hasAny = count > 0 || !!requests?.own.length;
  if (!open && (!available || isOld || !hasAny)) return null;

  const title = t['com.affine.card-activity.approvals']();
  return (
    <>
      <MenuItem
        icon={<SingleSelectCheckSolidIcon />}
        role="button"
        data-testid="card-approvals"
        aria-label={count ? `${title} (${count})` : title}
        onClick={() => setOpen(true)}
        postfix={
          count ? <span className={styles.count}>{count}</span> : undefined
        }
        postfixDisplay="always"
      >
        <span>{title}</span>
      </MenuItem>
      <Modal open={open} onOpenChange={setOpen} width={520} title={title}>
        <div className={styles.approvals}>
          {failed ? (
            <div className={styles.message} role="alert">
              {t['com.affine.team-service.unavailable.message']()}
              <Button onClick={() => setAttempt(value => value + 1)}>
                {t['Retry']()}
              </Button>
            </div>
          ) : null}
          <Requests
            title={t['com.affine.card-activity.approvals.to-decide']()}
            empty={t['com.affine.card-activity.approvals.none']()}
            requests={requests?.toDecide ?? []}
            service={service}
            nameOf={nameOf}
            onOpenCard={close}
          />
          {requests?.own.length ? (
            <Requests
              title={t['com.affine.card-activity.approvals.own']()}
              requests={requests.own}
              service={service}
              nameOf={nameOf}
              onOpenCard={close}
            />
          ) : null}
        </div>
      </Modal>
    </>
  );
};

const Requests = ({
  title,
  empty,
  requests,
  service,
  nameOf,
  onOpenCard,
}: {
  title: string;
  empty?: string;
  requests: FieldRequest[];
  service: CardActivityService;
  nameOf: (id: string) => string;
  onOpenCard: () => void;
}) => {
  const t = useI18n();
  return (
    <section>
      <h3 className={styles.sectionTitle}>{title}</h3>
      {requests.length ? null : <p className={styles.secondary}>{empty}</p>}
      {requests.map(request => (
        <RequestCard
          key={request.id}
          service={service}
          request={request}
          nameOf={nameOf}
          title={
            <WorkbenchLink
              className={styles.cardLink}
              to={`/${request.docId}?blockIds=${encodeURIComponent(request.cardId)}`}
              onClick={onOpenCard}
            >
              {request.cardTitle || t['Untitled']()}
            </WorkbenchLink>
          }
        />
      ))}
    </section>
  );
};
