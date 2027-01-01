import { Button, notify } from '@affine/component';
import { useAsyncCallback } from '@affine/core/components/hooks/affine-async-hooks';
import {
  type SlackPreference,
  TeamService,
  useTeamData,
  useTeamErrorText,
} from '@affine/core/modules/team-service';
import { useI18n } from '@affine/i18n';
import { useService } from '@toeverything/infra';
import { useCallback, useState } from 'react';

import { IntegrationSettingHeader } from '../setting';
import {
  SlackLoadError,
  SlackLoading,
  SlackTextField,
  SlackToggle,
} from './fields';
import { SlackIcon } from './icon';
import * as styles from './setting-panel.css';
import { isValidMemberId } from './validation';

export const SlackPreferencePanel = () => {
  const t = useI18n();
  const team = useService(TeamService);
  const errorText = useTeamErrorText();
  const {
    data: preference,
    error,
    setData,
    reload,
  } = useTeamData(
    useCallback(
      (signal: AbortSignal) => team.api.getSlackPreference(signal),
      [team]
    )
  );
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState<Partial<SlackPreference>>({});

  const patch = useCallback((value: Partial<SlackPreference>) => {
    setDraft(prev => ({ ...prev, ...value }));
  }, []);

  const save = useAsyncCallback(async () => {
    setSaving(true);
    try {
      setData(await team.api.updateSlackPreference(draft));
      setDraft({});
      notify.success({ title: t['com.affine.integration.slack.saved']() });
    } catch (err) {
      notify.error({
        title: t['com.affine.integration.slack.save-error'](),
        message: errorText(err),
      });
    } finally {
      setSaving(false);
    }
  }, [draft, errorText, setData, t, team]);

  const header = (
    <IntegrationSettingHeader
      icon={<SlackIcon />}
      name={t['com.affine.integration.slack-personal.name']()}
      desc={t['com.affine.integration.slack-personal.desc']()}
    />
  );

  if (!preference) {
    return (
      <div className={styles.stack}>
        {header}
        {error ? (
          <SlackLoadError error={error} onRetry={reload} />
        ) : (
          <SlackLoading />
        )}
      </div>
    );
  }

  const slackUserId =
    ('slackUserId' in draft ? draft.slackUserId : preference.slackUserId) ?? '';
  const valid = isValidMemberId(slackUserId);
  const dirty = Object.keys(draft).length > 0;

  return (
    <div className={styles.stack}>
      {header}
      <SlackTextField
        name={t['com.affine.integration.slack-personal.member-id']()}
        desc={t['com.affine.integration.slack-personal.member-id.desc']()}
        placeholder="U0123456789"
        value={slackUserId}
        error={
          !valid &&
          t['com.affine.integration.slack-personal.member-id.invalid']()
        }
        disabled={saving}
        onChange={value => patch({ slackUserId: value.trim() || null })}
      />
      <SlackToggle
        name={t['com.affine.integration.slack-personal.task-updates']()}
        checked={draft.taskUpdates ?? preference.taskUpdates}
        disabled={saving}
        onChange={taskUpdates => patch({ taskUpdates })}
      />
      <SlackToggle
        name={t['com.affine.integration.slack.morning']()}
        checked={draft.morningSummary ?? preference.morningSummary}
        disabled={saving}
        onChange={morningSummary => patch({ morningSummary })}
      />
      <SlackToggle
        name={t['com.affine.integration.slack.evening']()}
        checked={draft.eveningSummary ?? preference.eveningSummary}
        disabled={saving}
        onChange={eveningSummary => patch({ eveningSummary })}
      />
      <div className={styles.actions}>
        <Button
          variant="primary"
          onClick={save}
          loading={saving}
          disabled={!dirty || !valid || saving}
        >
          {t['Save']()}
        </Button>
      </div>
    </div>
  );
};
