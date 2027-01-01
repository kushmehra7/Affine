import { Button, Checkbox, notify, Skeleton } from '@affine/component';
import { useAsyncCallback } from '@affine/core/components/hooks/affine-async-hooks';
import {
  type ProtectedFields,
  TeamService,
  useTeamData,
  useTeamErrorText,
} from '@affine/core/modules/team-service';
import { useI18n } from '@affine/i18n';
import { useService } from '@toeverything/infra';
import { useCallback, useState } from 'react';

import * as styles from './styles.css';

const sameName = (a: string, b: string) =>
  a.trim().toLowerCase() === b.trim().toLowerCase();

/** Fields that only the creator of a card changes. Saved at once. */
export const ProtectedFieldsSetting = () => {
  const t = useI18n();
  const team = useService(TeamService);
  const errorText = useTeamErrorText();
  const [saving, setSaving] = useState(false);
  const { data, error, setData, reload } = useTeamData(
    useCallback(
      (signal: AbortSignal) => team.api.getProtectedFields(signal),
      [team]
    )
  );

  const save = useAsyncCallback(
    async (change: (current: ProtectedFields) => Partial<ProtectedFields>) => {
      setSaving(true);
      try {
        // The request replaces everything, so start from the newest state.
        const current = await team.api.getProtectedFields();
        const { dueDate, names } = { ...current, ...change(current) };
        setData(await team.api.setProtectedFields({ dueDate, names }));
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
    [errorText, setData, t, team]
  );

  const title = t['com.affine.settings.workspace.access.protected.title']();
  // Chosen names stay listed when their column was renamed or deleted.
  const options = data
    ? [
        ...data.available,
        ...data.names.filter(
          name => !data.available.some(other => sameName(other, name))
        ),
      ]
    : [];

  return (
    <section className={styles.module} data-testid="protected-fields">
      <div className={styles.moduleTitle}>{title}</div>
      <div className={styles.action}>
        <div className={styles.secondary}>
          {t['com.affine.settings.workspace.access.protected.description']()}
        </div>
        {data ? (
          <div className={styles.wrapRow} role="group" aria-label={title}>
            <Checkbox
              // Without a name a click on the label does nothing.
              name="protected-due-date"
              className={styles.role}
              label={t[
                'com.affine.settings.workspace.access.protected.due-date'
              ]()}
              checked={data.dueDate}
              disabled={saving}
              onChange={(_, dueDate) => save(() => ({ dueDate }))}
            />
            {options.map(name => (
              <Checkbox
                key={name}
                name={`protected-field:${name}`}
                className={styles.role}
                label={name}
                checked={data.names.some(other => sameName(other, name))}
                disabled={saving}
                onChange={(_, checked) =>
                  save(({ names }) => ({
                    names: [
                      ...names.filter(other => !sameName(other, name)),
                      ...(checked ? [name] : []),
                    ],
                  }))
                }
              />
            ))}
          </div>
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
