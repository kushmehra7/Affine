import {
  Button,
  Menu,
  notify,
  Skeleton,
  useConfirmModal,
} from '@affine/component';
import { useAsyncCallback } from '@affine/core/components/hooks/affine-async-hooks';
import {
  TeamService,
  useTeamData,
  useTeamErrorText,
} from '@affine/core/modules/team-service';
import { useI18n } from '@affine/i18n';
import { useService } from '@toeverything/infra';
import { useCallback, useEffect, useRef, useState } from 'react';

import { MemberPicker } from './member-picker';
import { useHasLeft } from './members';
import { Person } from './people';
import * as styles from './styles.css';
import { runViewOnlySteps, type ViewOnlySummary } from './view-only-steps';

type Action = 'apply' | 'undo';
interface Run {
  userId: string;
  running: boolean;
  summary: ViewOnlySummary | null;
}

/**
 * Sets AFFiNE's own role "Reader" for one person on every existing doc. It
 * never touches the person's workspace role: changing that to External would
 * remove them from the workspace.
 */
export const ViewOnlyPeople = () => {
  const t = useI18n();
  const team = useService(TeamService);
  const errorText = useTeamErrorText();
  const { data, error, reload } = useTeamData(
    useCallback(
      (signal: AbortSignal) => team.api.getViewOnlyPeople(signal),
      [team]
    )
  );
  // People without any view-only doc: just chosen, or just undone.
  const [chosen, setChosen] = useState<string[]>([]);
  const [run, setRun] = useState<Run | null>(null);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  const choose = useCallback((userId: string) => {
    setChosen(current => [...new Set([...current, userId])]);
  }, []);

  const start = useAsyncCallback(
    async (userId: string, action: Action) => {
      controller.current = new AbortController();
      const { signal } = controller.current;
      choose(userId);
      setRun({ userId, running: true, summary: null });
      try {
        await runViewOnlySteps(
          after =>
            action === 'apply'
              ? team.api.applyViewOnly(userId, after, signal)
              : team.api.undoViewOnly(userId, after, signal),
          signal,
          summary => setRun({ userId, running: true, summary })
        );
      } catch (error) {
        if (signal.aborted) return;
        notify.error({
          title: t['com.affine.settings.workspace.access.view-only.stopped'](),
          message: errorText(error),
        });
      }
      if (signal.aborted) return;
      setRun(current => current && { ...current, running: false });
      reload();
    },
    [choose, errorText, reload, t, team]
  );

  const people = data && [
    ...data,
    ...chosen
      .filter(id => !data.some(({ userId }) => userId === id))
      .map(userId => ({ userId, docs: 0 })),
  ];

  return (
    <section className={styles.module} data-testid="team-view-only">
      <div className={styles.moduleTitle}>
        {t['com.affine.settings.workspace.access.view-only.title']()}
      </div>
      <div className={styles.action}>
        <div className={styles.secondary}>
          {t['com.affine.settings.workspace.access.view-only.description']()}
        </div>
        {people ? (
          <Menu
            items={
              <MemberPicker
                excluded={people.map(({ userId }) => userId)}
                onPick={choose}
              />
            }
          >
            <Button style={{ alignSelf: 'flex-start' }}>
              {t['com.affine.settings.workspace.access.view-only.choose']()}
            </Button>
          </Menu>
        ) : error ? (
          <div className={styles.message} role="alert">
            {errorText(error)}
            <Button onClick={reload}>
              {t['com.affine.settings.workspace.access.retry']()}
            </Button>
          </div>
        ) : (
          <Skeleton height={28} />
        )}
      </div>
      {people?.map(({ userId, docs }) => (
        <ViewOnlyPerson
          key={userId}
          userId={userId}
          docs={docs}
          run={run?.userId === userId ? run : null}
          disabled={!!run?.running}
          onStart={start}
        />
      ))}
    </section>
  );
};

const ViewOnlyPerson = ({
  userId,
  docs,
  run,
  disabled,
  onStart,
}: {
  userId: string;
  docs: number;
  run: Run | null;
  disabled: boolean;
  onStart: (userId: string, action: Action) => void;
}) => {
  const t = useI18n();
  const hasLeft = useHasLeft(userId);
  const { openConfirmModal } = useConfirmModal();

  const confirmApply = useCallback(() => {
    openConfirmModal({
      title: t['com.affine.settings.workspace.access.view-only.apply'](),
      description: t['com.affine.settings.workspace.access.view-only.limits'](),
      confirmText: t['com.affine.settings.workspace.access.view-only.apply'](),
      cancelText: t['Cancel'](),
      onConfirm: () => onStart(userId, 'apply'),
    });
  }, [onStart, openConfirmModal, t, userId]);

  return (
    <div className={styles.action}>
      <div className={styles.wrapRow}>
        <Person userId={userId} />
        <span className={styles.secondary}>
          {t['com.affine.settings.workspace.access.view-only.count']({
            count: String(docs),
          })}
        </span>
      </div>
      {run?.summary ? (
        <div className={styles.secondary} role="status">
          {run.running
            ? t['com.affine.settings.workspace.access.view-only.running']({
                remaining: String(run.summary.remaining),
              })
            : t['com.affine.settings.workspace.access.view-only.result']({
                changed: String(run.summary.changed),
                already: String(run.summary.already),
                own: String(run.summary.ownDocs),
                failed: String(run.summary.failed),
              })}
        </div>
      ) : null}
      <div className={styles.actions}>
        {docs ? (
          <Button disabled={disabled} onClick={() => onStart(userId, 'undo')}>
            {t['com.affine.settings.workspace.access.view-only.undo']()}
          </Button>
        ) : null}
        {hasLeft ? null : (
          <Button
            variant="primary"
            loading={!!run?.running}
            disabled={disabled}
            onClick={confirmApply}
          >
            {docs
              ? t['com.affine.settings.workspace.access.view-only.again']()
              : t['com.affine.settings.workspace.access.view-only.apply']()}
          </Button>
        )}
      </div>
    </div>
  );
};
