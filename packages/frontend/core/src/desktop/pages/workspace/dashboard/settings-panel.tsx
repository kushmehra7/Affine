import { Button, Input, notify } from '@affine/component';
import { useAsyncCallback } from '@affine/core/components/hooks/affine-async-hooks';
import { TaskReportService } from '@affine/core/modules/task-dashboard';
import type { TaskReportSettings } from '@affine/core/modules/task-dashboard/types';
import { isValidTimezone } from '@affine/core/modules/task-dashboard/utils/report';
import { useTeamErrorText } from '@affine/core/modules/team-service';
import { useI18n } from '@affine/i18n';
import { useService } from '@toeverything/infra';
import { useMemo, useState } from 'react';

import * as styles from './dashboard.css';

export const SettingsPanel = ({
  settings,
  onSaved,
}: {
  settings: TaskReportSettings;
  onSaved: (settings: TaskReportSettings) => void;
}) => {
  const t = useI18n();
  const service = useService(TaskReportService);
  const errorText = useTeamErrorText();
  const [statuses, setStatuses] = useState(settings.doneStatuses.join(', '));
  const [timezone, setTimezone] = useState(settings.timezone);
  const [saving, setSaving] = useState(false);

  const doneStatuses = useMemo(
    () => [
      ...new Set(
        statuses
          .split(',')
          .map(s => s.trim())
          .filter(Boolean)
      ),
    ],
    [statuses]
  );
  const timezoneValid = isValidTimezone(timezone.trim());

  const save = useAsyncCallback(async () => {
    setSaving(true);
    try {
      onSaved(
        await service.updateSettings({
          doneStatuses,
          timezone: timezone.trim(),
        })
      );
      notify.success({ title: t['com.affine.dashboard.settings.saved']() });
    } catch (err) {
      notify.error({
        title: t['com.affine.dashboard.settings.failed'](),
        message: errorText(err),
      });
    } finally {
      setSaving(false);
    }
  }, [doneStatuses, errorText, onSaved, service, t, timezone]);

  return (
    <section className={styles.card}>
      <div className={styles.settings}>
        <label>{t['com.affine.dashboard.settings.done']()}</label>
        <Input
          aria-label={t['com.affine.dashboard.settings.done']()}
          value={statuses}
          onChange={setStatuses}
        />
        <div className={styles.secondary}>
          {t['com.affine.dashboard.settings.done-hint']()}
        </div>
        <label>{t['com.affine.dashboard.settings.timezone']()}</label>
        <Input
          aria-label={t['com.affine.dashboard.settings.timezone']()}
          value={timezone}
          onChange={setTimezone}
          status={timezoneValid ? 'default' : 'error'}
        />
        <div className={styles.secondary}>
          {t['com.affine.dashboard.settings.timezone-hint']()}
        </div>
        {timezoneValid ? null : (
          <div className={styles.error} role="alert">
            {t['com.affine.dashboard.settings.timezone-invalid']()}
          </div>
        )}
        <div>
          <Button
            variant="primary"
            loading={saving}
            disabled={saving || !timezoneValid || doneStatuses.length === 0}
            onClick={save}
          >
            {t['com.affine.dashboard.settings.save']()}
          </Button>
        </div>
      </div>
    </section>
  );
};
