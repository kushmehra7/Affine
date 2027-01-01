import { Button, Menu, notify } from '@affine/component';
import { useAsyncCallback } from '@affine/core/components/hooks/affine-async-hooks';
import {
  type AssigneeName,
  TeamService,
  useTeamData,
  useTeamErrorText,
} from '@affine/core/modules/team-service';
import { useI18n } from '@affine/i18n';
import { useService } from '@toeverything/infra';
import { useCallback, useState } from 'react';

import { MemberPicker } from '../../access/member-picker';
import { SlackLoading } from './fields';
import * as styles from './setting-panel.css';

/**
 * Boards may assign work with a list of names instead of a member column. Here
 * the owner and service admins decide which member each name means.
 */
export const BoardNames = () => {
  const t = useI18n();
  const team = useService(TeamService);
  const errorText = useTeamErrorText();
  const [saving, setSaving] = useState(false);
  const { data, error, setData, reload } = useTeamData(
    useCallback(
      (signal: AbortSignal) => team.api.getAssigneeNames(signal),
      [team]
    )
  );

  const change = useAsyncCallback(
    async (request: () => Promise<AssigneeName[]>) => {
      setSaving(true);
      try {
        setData(await request());
        team.sharedSettingsChanged();
      } catch (err) {
        notify.error({
          title: t['com.affine.integration.slack.names.error'](),
          message: errorText(err),
        });
      } finally {
        setSaving(false);
      }
    },
    [errorText, setData, t, team]
  );

  return (
    <section className={styles.people} data-testid="board-names">
      <div>
        <h2 className={styles.sectionTitle}>
          {t['com.affine.integration.slack.names.title']()}
        </h2>
        <p className={styles.saved}>
          {t['com.affine.integration.slack.names.desc']()}
        </p>
      </div>
      {data ? (
        data.length ? (
          <ul className={styles.peopleList}>
            {data.map(item => (
              <BoardName
                key={item.name}
                item={item}
                disabled={saving}
                onMatch={userId =>
                  change(() => team.api.matchAssigneeName(item.name, userId))
                }
                onReset={() =>
                  change(() => team.api.resetAssigneeName(item.name))
                }
              />
            ))}
          </ul>
        ) : (
          <p className={styles.saved}>
            {t['com.affine.integration.slack.names.empty']()}
          </p>
        )
      ) : error ? (
        <div className={styles.loadError} role="alert">
          <span className={styles.saved}>{errorText(error)}</span>
          <Button onClick={reload}>{t['Retry']()}</Button>
        </div>
      ) : (
        <SlackLoading />
      )}
    </section>
  );
};

const BoardName = ({
  item: { name, userId, userName, source, candidates },
  disabled,
  onMatch,
  onReset,
}: {
  item: AssigneeName;
  disabled: boolean;
  onMatch: (userId: string | null) => void;
  onReset: () => void;
}) => {
  const t = useI18n();
  const nobody = source === 'manual' && userId === null;
  const how =
    source === 'auto'
      ? t['com.affine.integration.slack.names.auto']()
      : source === 'manual'
        ? t['com.affine.integration.slack.names.manual']()
        : candidates.length > 1
          ? t['com.affine.integration.slack.names.several']({
              names: candidates.map(candidate => candidate.name).join(', '),
            })
          : t['com.affine.integration.slack.names.none']();

  return (
    <li className={styles.boardName} aria-label={name}>
      <div className={styles.personMain}>
        <div className={styles.personName}>
          {name} →{' '}
          {nobody
            ? t['com.affine.integration.slack.names.is-nobody']()
            : (userName ?? '—')}
        </div>
        <div className={styles.saved}>{how}</div>
      </div>
      <div className={styles.boardNameActions}>
        <Menu
          items={
            <MemberPicker
              includeOwner
              excluded={userId ? [userId] : []}
              onPick={onMatch}
            />
          }
        >
          <Button disabled={disabled}>
            {t['com.affine.integration.slack.names.choose']()}
          </Button>
        </Menu>
        {nobody ? null : (
          <Button disabled={disabled} onClick={() => onMatch(null)}>
            {t['com.affine.integration.slack.names.nobody']()}
          </Button>
        )}
        {source === 'manual' ? (
          <Button disabled={disabled} onClick={onReset}>
            {t['com.affine.integration.slack.names.reset']()}
          </Button>
        ) : null}
      </div>
    </li>
  );
};
