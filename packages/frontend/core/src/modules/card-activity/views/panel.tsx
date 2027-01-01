import {
  Button,
  notify,
  Skeleton,
  Tabs,
  useConfirmModal,
} from '@affine/component';
import {
  type CardComment,
  type CardItem,
  useTeamErrorText,
} from '@affine/core/modules/team-service';
import { i18nTime, useI18n } from '@affine/i18n';
import { useLiveData } from '@toeverything/infra';
import { useCallback, useMemo, useState } from 'react';

import type { CardActivityService } from '../services/card-activity';
import { CommentBox, type Person } from './comment-box';
import * as styles from './panel.css';
import { RequestCard, ValueChange } from './request-card';
import { itemKey, useCardActivity } from './use-card-activity';

const TABS = ['all', 'comments', 'history'] as const;
type Tab = (typeof TABS)[number];

interface PanelProps {
  service: CardActivityService;
  docId: string;
  cardId: string;
}

const Time = ({ at }: { at: string }) => (
  <time
    dateTime={at}
    title={i18nTime(at, { absolute: { accuracy: 'minute' } })}
    className={styles.time}
  >
    {i18nTime(at, {
      relative: { max: [1, 'day'], accuracy: 'minute' },
      absolute: { accuracy: 'minute' },
    })}
  </time>
);

/** Comments, history and pending approvals of one card. */
export const CardActivityPanel = ({ service, docId, cardId }: PanelProps) => (
  // Another card starts anew. Its unsent comment is kept by the service.
  <Panel
    key={`${docId}:${cardId}`}
    service={service}
    docId={docId}
    cardId={cardId}
  />
);

const Panel = ({ service, docId, cardId }: PanelProps) => {
  const t = useI18n();
  const errorText = useTeamErrorText();
  const status = useLiveData(service.team.status$);
  const card = useMemo(() => ({ docId, cardId }), [cardId, docId]);
  const { data, error, reload, loadMore, loadingMore } = useCardActivity(
    service,
    card
  );
  const [tab, setTab] = useState<Tab>('all');

  const people = useMemo(() => data?.people ?? [], [data]);
  const names = useMemo(
    () => new Map(people.map(({ id, name }) => [id, name])),
    [people]
  );
  const nameOf = useCallback(
    (id: string) =>
      names.get(id) || t['com.affine.card-activity.unknown-person'](),
    [names, t]
  );

  const draftKey = `${docId}:${cardId}`;
  const saveDraft = useCallback(
    (text: string) => {
      if (text) service.drafts.set(draftKey, text);
      else service.drafts.delete(draftKey);
    },
    [draftKey, service]
  );

  const attempt = useCallback(
    async (action: () => Promise<unknown>) => {
      try {
        await action();
        service.changed();
        return true;
      } catch (error) {
        notify.error({
          title: t['com.affine.card-activity.comment.error'](),
          message: errorText(error),
        });
        return false;
      }
    },
    [errorText, service, t]
  );

  const items =
    data?.items.filter(
      item =>
        tab === 'all' || (item.type === 'comment') === (tab === 'comments')
    ) ?? [];

  return (
    <section
      className={styles.panel}
      aria-label={t['com.affine.card-activity.title']()}
      data-testid="card-activity"
    >
      <Tabs.Root value={tab} onValueChange={value => setTab(value as Tab)}>
        <Tabs.List className={styles.tabs}>
          {TABS.map(name => (
            <Tabs.Trigger key={name} value={name}>
              {t[`com.affine.card-activity.tab.${name}`]()}
            </Tabs.Trigger>
          ))}
        </Tabs.List>
      </Tabs.Root>

      {data ? (
        <>
          {error ? (
            <div className={styles.stale} role="status">
              {t['com.affine.card-activity.stale']()}
              <Button onClick={reload}>{t['Retry']()}</Button>
            </div>
          ) : null}
          <div className={styles.scroll}>
            {data.requests.map(request => (
              <RequestCard
                key={request.id}
                service={service}
                request={request}
                nameOf={nameOf}
              />
            ))}
            {items.length ? (
              <ul className={styles.list}>
                {items.map(item => (
                  <li key={itemKey(item)} className={styles.item}>
                    <Item
                      item={item}
                      people={people}
                      nameOf={nameOf}
                      service={service}
                      attempt={attempt}
                    />
                  </li>
                ))}
              </ul>
            ) : (
              <p className={styles.secondary}>
                {t[
                  tab === 'comments'
                    ? 'com.affine.card-activity.no-comments'
                    : 'com.affine.card-activity.no-history'
                ]()}
              </p>
            )}
            {data.next ? (
              <Button
                loading={loadingMore}
                disabled={loadingMore}
                onClick={() => {
                  loadMore().catch(console.error);
                }}
              >
                {t['com.affine.card-activity.load-more']()}
              </Button>
            ) : null}
          </div>
          {tab === 'history' ? null : data.canComment ? (
            <CommentBox
              label={t['com.affine.card-activity.comment.placeholder']()}
              submitText={t['com.affine.card-activity.comment.send']()}
              initial={service.drafts.get(draftKey)}
              people={people}
              onChange={saveDraft}
              onSubmit={(body, mentions) =>
                attempt(() =>
                  service.team.api.addCardComment(card, { body, mentions })
                )
              }
            />
          ) : (
            <p className={styles.footer}>
              {t['com.affine.card-activity.comment.not-allowed']()}
            </p>
          )}
        </>
      ) : status === 'off' || status === 'absent' ? (
        <p className={styles.footer}>{t['com.affine.team-service.absent']()}</p>
      ) : error ? (
        <div className={styles.message} role="alert">
          {errorText(error)}
          <Button onClick={reload}>{t['Retry']()}</Button>
        </div>
      ) : (
        <div className={styles.message} aria-busy="true">
          <Skeleton />
          <Skeleton />
          <Skeleton />
        </div>
      )}
    </section>
  );
};

interface ItemProps<T> {
  item: T;
  people: Person[];
  nameOf: (id: string) => string;
  service: CardActivityService;
  attempt: (action: () => Promise<unknown>) => Promise<boolean>;
}

const Item = ({ item, ...props }: ItemProps<CardItem>) => {
  const t = useI18n();
  const { nameOf } = props;
  if (item.type === 'comment') return <Comment item={item} {...props} />;

  const [who, what] =
    item.type === 'request'
      ? [
          nameOf(item.actorId),
          t[`com.affine.card-activity.request.${item.event}`]({
            field: item.field,
          }),
        ]
      : [
          item.actorIds
            .map(nameOf)
            .join(` ${t['com.affine.card-activity.or']()} `) ||
            (item.kind === 'baseline'
              ? ''
              : t['com.affine.card-activity.unknown-person']()),
          t[`com.affine.card-activity.change.${item.kind}`](),
        ];
  return (
    <>
      <div className={styles.head}>
        <span>
          {who ? <strong>{who}</strong> : null} {what}
        </span>
        <Time at={item.at} />
      </div>
      {item.type === 'request' ? (
        <>
          <ValueChange from={item.from} to={item.to} />
          {item.reason ? (
            <div className={styles.body}>{item.reason}</div>
          ) : null}
        </>
      ) : (
        item.changes.map(({ field, from, to }) => (
          <div key={field} className={styles.change}>
            <span className={styles.secondary}>{field}</span>
            <ValueChange from={from} to={to} />
          </div>
        ))
      )}
    </>
  );
};

const Comment = ({
  item,
  people,
  nameOf,
  service,
  attempt,
}: ItemProps<CardComment>) => {
  const t = useI18n();
  const { openConfirmModal } = useConfirmModal();
  const [editing, setEditing] = useState(false);

  const remove = () =>
    openConfirmModal({
      title: t['com.affine.card-activity.comment.delete.title'](),
      description: t['com.affine.card-activity.comment.delete.description'](),
      confirmText: t['com.affine.card-activity.comment.delete'](),
      cancelText: t['Cancel'](),
      confirmButtonOptions: { variant: 'error' },
      onConfirm: async () => {
        await attempt(() => service.team.api.deleteCardComment(item.id));
      },
    });

  return (
    <>
      <div className={styles.head}>
        <strong>{nameOf(item.authorId)}</strong>
        <span>
          <Time at={item.at} />
          {item.editedAt && item.body !== null ? (
            <span className={styles.time}>
              {' '}
              ({t['com.affine.card-activity.comment.edited']()})
            </span>
          ) : null}
        </span>
      </div>
      {item.body === null ? (
        <div className={styles.secondary}>
          {t['com.affine.card-activity.comment.deleted']()}
        </div>
      ) : editing ? (
        <CommentBox
          autoFocus
          label={t['com.affine.card-activity.comment.edit']()}
          submitText={t['Save']()}
          initial={item.body}
          people={people}
          onCancel={() => setEditing(false)}
          onSubmit={async (body, mentions) => {
            const saved = await attempt(() =>
              service.team.api.editCardComment(item.id, { body, mentions })
            );
            if (saved) setEditing(false);
            return false;
          }}
        />
      ) : (
        <>
          <div className={styles.body}>{item.body}</div>
          {item.canEdit || item.canDelete ? (
            <div className={styles.commentActions}>
              {item.canEdit ? (
                <button
                  type="button"
                  className={styles.link}
                  onClick={() => setEditing(true)}
                >
                  {t['com.affine.card-activity.comment.edit']()}
                </button>
              ) : null}
              {item.canDelete ? (
                <button type="button" className={styles.link} onClick={remove}>
                  {t['com.affine.card-activity.comment.delete']()}
                </button>
              ) : null}
            </div>
          ) : null}
        </>
      )}
    </>
  );
};
