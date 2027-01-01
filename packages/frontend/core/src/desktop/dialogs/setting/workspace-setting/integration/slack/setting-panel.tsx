import { Button, Checkbox, notify, useConfirmModal } from '@affine/component';
import { useAsyncCallback } from '@affine/core/components/hooks/affine-async-hooks';
import { useLastKnownModuleAccess } from '@affine/core/modules/module-access';
import {
  type SlackSettingsInput,
  TeamService,
  useTeamData,
  useTeamErrorText,
} from '@affine/core/modules/team-service';
import { useI18n } from '@affine/i18n';
import { useLiveData, useService } from '@toeverything/infra';
import { useCallback, useState } from 'react';

import { IntegrationSettingHeader, IntegrationSettingItem } from '../setting';
import { BoardNames } from './board-names';
import {
  SlackLoadError,
  SlackLoading,
  SlackTextField,
  SlackToggle,
} from './fields';
import { SlackIcon } from './icon';
import { SlackPeople } from './people';
import * as styles from './setting-panel.css';
import { isValidTime, isValidTimezone } from './validation';

const DEFAULT_TIMEZONE = 'Asia/Kolkata';
/** As the service counts them, from Monday. */
const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7];

// the token is held apart from the draft so it is never mixed with server data
type Draft = Omit<SlackSettingsInput, 'botToken'>;

export const SlackSettingPanel = () => {
  const t = useI18n();
  const canConfigure = useLastKnownModuleAccess('slack.configure');
  const canViewPeople = useLastKnownModuleAccess('slack.viewPeople');
  const me = useLiveData(useService(TeamService).me$);

  return (
    <div className={styles.stack}>
      <IntegrationSettingHeader
        icon={<SlackIcon />}
        name={t['com.affine.integration.slack.name']()}
        desc={t['com.affine.integration.slack.desc']()}
      />
      {canConfigure ? (
        <WorkspaceSlackSettings canViewPeople={canViewPeople} />
      ) : canViewPeople ? (
        // Without the settings nobody knows here what is missing: Slack tells.
        <SlackPeople canFetchDefault canFetchChannel={false} canLink={false} />
      ) : null}
      {me?.isServiceAdmin ? <BoardNames /> : null}
    </div>
  );
};

const WorkspaceSlackSettings = ({
  canViewPeople,
}: {
  canViewPeople: boolean;
}) => {
  const t = useI18n();
  const team = useService(TeamService);
  const errorText = useTeamErrorText();
  const { openConfirmModal } = useConfirmModal();
  const {
    data: settings,
    error,
    setData,
    reload,
  } = useTeamData(
    useCallback(
      (signal: AbortSignal) => team.api.getSlackSettings(signal),
      [team]
    )
  );
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [draft, setDraft] = useState<Draft>({});
  const [token, setToken] = useState('');

  const patch = useCallback((value: Draft) => {
    setDraft(prev => ({ ...prev, ...value }));
  }, []);

  const submit = useCallback(
    async (input: SlackSettingsInput) => {
      setSaving(true);
      try {
        setData(await team.api.updateSlackSettings(input));
        if (input.timezone) team.sharedSettingsChanged();
        notify.success({ title: t['com.affine.integration.slack.saved']() });
        return true;
      } catch (err) {
        notify.error({
          title: t['com.affine.integration.slack.save-error'](),
          message: errorText(err),
        });
        return false;
      } finally {
        setSaving(false);
      }
    },
    [errorText, setData, t, team]
  );

  const save = useAsyncCallback(async () => {
    const botToken = token.trim();
    const saved = await submit(botToken ? { ...draft, botToken } : draft);
    if (saved) {
      setToken('');
      setDraft({});
    }
  }, [draft, submit, token]);

  const removeToken = useCallback(() => {
    openConfirmModal({
      title: t['com.affine.integration.slack.token.remove.title'](),
      description: t['com.affine.integration.slack.token.remove.desc'](),
      confirmText: t['com.affine.integration.slack.token.remove'](),
      cancelText: t['Cancel'](),
      confirmButtonOptions: { variant: 'error' },
      onConfirm: async () => {
        if (await submit({ botToken: null })) setToken('');
      },
    });
  }, [openConfirmModal, submit, t]);

  const test = useAsyncCallback(async () => {
    setTesting(true);
    try {
      await team.api.sendSlackTest();
      notify.success({ title: t['com.affine.integration.slack.test.sent']() });
    } catch (err) {
      notify.error({
        title: t['com.affine.integration.slack.test.failed'](),
        message: errorText(err),
      });
    } finally {
      setTesting(false);
    }
  }, [errorText, t, team]);

  if (!settings) {
    return error ? (
      <SlackLoadError error={error} onRetry={reload} />
    ) : (
      <SlackLoading />
    );
  }

  const text = (
    key:
      | 'summaryChannelId'
      | 'updatesChannelId'
      | 'timezone'
      | 'morningTime'
      | 'eveningTime'
  ) => draft[key] ?? (key in draft ? '' : (settings[key] ?? ''));
  const flag = (
    key:
      | 'enabled'
      | 'morningEnabled'
      | 'eveningEnabled'
      | 'dmSummaryEnabled'
      | 'dmTaskUpdatesEnabled'
  ) => draft[key] ?? settings[key];

  const summaryChannelId = text('summaryChannelId');
  const updatesChannelId = text('updatesChannelId');
  const timezone = text('timezone');
  const morningTime = text('morningTime');
  const eveningTime = text('eveningTime');

  const daysOff = draft.daysOff ?? settings.daysOff;
  // Sunday first, so Sunday (7) is found with `% 7`.
  const dayNames = t['com.affine.calendar-date-picker.week-days']().split(',');

  const timeError = t['com.affine.integration.slack.time.invalid']();
  const valid =
    isValidTimezone(timezone) &&
    isValidTime(morningTime) &&
    isValidTime(eveningTime);
  const dirty = !!token.trim() || Object.keys(draft).length > 0;
  const canTest =
    settings.hasBotToken && !!settings.summaryChannelId && !dirty && !saving;

  return (
    <>
      <SlackToggle
        name={t['com.affine.integration.slack.enabled']()}
        checked={flag('enabled')}
        disabled={saving}
        onChange={enabled => patch({ enabled })}
      />
      <SlackTextField
        name={t['com.affine.integration.slack.token']()}
        desc={t['com.affine.integration.slack.token.desc']()}
        type="password"
        autoComplete="new-password"
        placeholder={settings.hasBotToken ? '••••••••' : 'xoxb-…'}
        value={token}
        disabled={saving}
        onChange={setToken}
      >
        {settings.hasBotToken ? (
          <div className={styles.tokenActions}>
            <span className={styles.saved}>
              {t['com.affine.integration.slack.token.saved']()}
            </span>
            <Button onClick={removeToken} disabled={saving}>
              {t['com.affine.integration.slack.token.remove']()}
            </Button>
          </div>
        ) : null}
      </SlackTextField>
      <SlackTextField
        name={t['com.affine.integration.slack.summary-channel']()}
        desc={t['com.affine.integration.slack.summary-channel.desc']()}
        placeholder="#daily-summary"
        value={summaryChannelId}
        disabled={saving}
        onChange={value =>
          patch({ summaryChannelId: value.trim() ? value : null })
        }
      />
      <SlackTextField
        name={t['com.affine.integration.slack.updates-channel']()}
        desc={t['com.affine.integration.slack.updates-channel.desc']()}
        placeholder="#task-updates"
        value={updatesChannelId}
        disabled={saving}
        onChange={value =>
          patch({ updatesChannelId: value.trim() ? value : null })
        }
      />
      <SlackTextField
        name={t['com.affine.integration.slack.timezone']()}
        desc={t['com.affine.integration.slack.timezone.desc']()}
        placeholder={DEFAULT_TIMEZONE}
        value={timezone}
        error={
          !isValidTimezone(timezone) &&
          t['com.affine.integration.slack.timezone.invalid']()
        }
        disabled={saving}
        onChange={value => patch({ timezone: value.trim() })}
      />
      <SlackToggle
        name={t['com.affine.integration.slack.morning']()}
        checked={flag('morningEnabled')}
        disabled={saving}
        onChange={morningEnabled => patch({ morningEnabled })}
      />
      <SlackTextField
        name={t['com.affine.integration.slack.morning-time']()}
        type="time"
        value={morningTime}
        error={!isValidTime(morningTime) && timeError}
        disabled={saving}
        onChange={value => patch({ morningTime: value })}
      />
      <SlackToggle
        name={t['com.affine.integration.slack.evening']()}
        checked={flag('eveningEnabled')}
        disabled={saving}
        onChange={eveningEnabled => patch({ eveningEnabled })}
      />
      <SlackTextField
        name={t['com.affine.integration.slack.evening-time']()}
        type="time"
        value={eveningTime}
        error={!isValidTime(eveningTime) && timeError}
        disabled={saving}
        onChange={value => patch({ eveningTime: value })}
      />
      <IntegrationSettingItem
        name={t['com.affine.integration.slack.days-off']()}
        desc={t['com.affine.integration.slack.days-off.desc']()}
      >
        <div
          className={styles.days}
          role="group"
          aria-label={t['com.affine.integration.slack.days-off']()}
        >
          {WEEKDAYS.map(day => (
            <Checkbox
              key={day}
              name={`days-off:${day}`}
              label={dayNames[day % 7]}
              checked={daysOff.includes(day)}
              disabled={saving}
              onChange={(_, checked) =>
                patch({
                  daysOff: WEEKDAYS.filter(other =>
                    other === day ? checked : daysOff.includes(other)
                  ),
                })
              }
            />
          ))}
        </div>
      </IntegrationSettingItem>
      <IntegrationSettingItem
        name={t['com.affine.integration.slack.channel-shows']()}
        desc={t['com.affine.integration.slack.channel-shows.desc']()}
      >
        <select
          className={styles.select}
          aria-label={t['com.affine.integration.slack.channel-shows']()}
          value={draft.channelShows ?? settings.channelShows}
          disabled={saving}
          onChange={event =>
            patch({
              channelShows:
                event.currentTarget.value === 'all' ? 'all' : 'high',
            })
          }
        >
          <option value="high">
            {t['com.affine.integration.slack.channel-shows.high']()}
          </option>
          <option value="all">
            {t['com.affine.integration.slack.channel-shows.all']()}
          </option>
        </select>
      </IntegrationSettingItem>
      <SlackToggle
        name={t['com.affine.integration.slack.dm-summary']()}
        checked={flag('dmSummaryEnabled')}
        disabled={saving}
        onChange={dmSummaryEnabled => patch({ dmSummaryEnabled })}
      />
      <SlackToggle
        name={t['com.affine.integration.slack.dm-task-updates']()}
        checked={flag('dmTaskUpdatesEnabled')}
        disabled={saving}
        onChange={dmTaskUpdatesEnabled => patch({ dmTaskUpdatesEnabled })}
      />
      <div className={styles.actions}>
        <Button onClick={test} loading={testing} disabled={!canTest || testing}>
          {t['com.affine.integration.slack.test']()}
        </Button>
        <Button
          variant="primary"
          onClick={save}
          loading={saving}
          disabled={!dirty || !valid || saving}
        >
          {t['Save']()}
        </Button>
      </div>
      {canViewPeople ? (
        <SlackPeople
          canFetchDefault={settings.hasBotToken && !!settings.summaryChannelId}
          canFetchChannel={settings.hasBotToken}
          canLink={settings.hasBotToken}
        />
      ) : null}
    </>
  );
};
