import { Button, notify, Skeleton } from '@affine/component';
import { useAsyncCallback } from '@affine/core/components/hooks/affine-async-hooks';
import {
  TeamService,
  useTeamData,
  useTeamErrorText,
} from '@affine/core/modules/team-service';
import { useI18n } from '@affine/i18n';
import { useService } from '@toeverything/infra';
import { useCallback, useState } from 'react';

import { People } from './people';
import * as styles from './styles.css';

/** One of the service's lists of people. Each change is saved at once. */
export const PeopleList = ({
  list,
  title,
  description,
  canEdit,
}: {
  list: 'admins' | 'tasks-only';
  title: string;
  description: string;
  canEdit: boolean;
}) => {
  const t = useI18n();
  const team = useService(TeamService);
  const errorText = useTeamErrorText();
  const [saving, setSaving] = useState(false);
  const { data, error, setData, reload } = useTeamData(
    useCallback(
      (signal: AbortSignal) => team.api.getPeople(list, signal),
      [list, team]
    )
  );

  const save = useAsyncCallback(
    async (change: (userIds: string[]) => string[]) => {
      setSaving(true);
      try {
        // The request replaces the whole list, so start from the newest one.
        const current = await team.api.getPeople(list);
        setData(await team.api.setPeople(list, change(current)));
        notify.success({
          title: t['com.affine.settings.workspace.access.saved'](),
        });
        team.refresh();
      } catch (error) {
        notify.error({
          title: t['com.affine.settings.workspace.access.save-error'](),
          message: errorText(error),
        });
      } finally {
        setSaving(false);
      }
    },
    [errorText, list, setData, t, team]
  );

  return (
    <section className={styles.module} data-testid={`team-people:${list}`}>
      <div className={styles.moduleTitle}>{title}</div>
      <div className={styles.action}>
        <div className={styles.secondary}>{description}</div>
        {data ? (
          <People
            label={title}
            hideLabel
            userIds={data}
            disabled={saving}
            readonly={!canEdit}
            onAdd={id =>
              save(current => [...current.filter(other => other !== id), id])
            }
            onRemove={id =>
              save(current => current.filter(other => other !== id))
            }
          />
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
    </section>
  );
};
