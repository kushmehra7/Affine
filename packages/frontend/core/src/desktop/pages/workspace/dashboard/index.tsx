import {
  Button,
  DatePicker,
  Loading,
  Menu,
  MenuItem,
  MenuTrigger,
} from '@affine/component';
import { Header } from '@affine/core/components/pure/header';
import { useLastKnownModuleAccess } from '@affine/core/modules/module-access';
import { TaskReportService } from '@affine/core/modules/task-dashboard';
import type {
  TaskReport,
  TaskReportSettings,
} from '@affine/core/modules/task-dashboard/types';
import { downloadCsv } from '@affine/core/modules/task-dashboard/utils/csv';
import {
  closedCardRows,
  type DayRange,
  formatDay,
  formatHours,
  formatRate,
  isValidTimezone,
  presetRange,
  type RangePreset,
  rangeToInput,
} from '@affine/core/modules/task-dashboard/utils/report';
import {
  TeamService,
  useTeamErrorText,
} from '@affine/core/modules/team-service';
import {
  ViewBody,
  ViewHeader,
  ViewIcon,
  ViewTitle,
} from '@affine/core/modules/workbench';
import { useI18n } from '@affine/i18n';
import { useLiveData, useService } from '@toeverything/infra';
import clsx from 'clsx';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { DaysChart, StatusChart } from './charts';
import * as styles from './dashboard.css';
import { SettingsPanel } from './settings-panel';
import { ClosedCardsTable, PeopleTable } from './tables';

const PRESETS: RangePreset[] = [7, 30, 90];
const browserTimezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

const DayPickerButton = ({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) => (
  <Menu items={<DatePicker value={value} onChange={onChange} />}>
    <Button aria-label={`${label}: ${value}`}>
      {label}: {value}
    </Button>
  </Menu>
);

const Dashboard = () => {
  const t = useI18n();
  const service = useService(TaskReportService);
  const errorText = useTeamErrorText();
  const canViewTeam = useLastKnownModuleAccess('dashboard.viewTeam');
  const canExport = useLastKnownModuleAccess('dashboard.export');
  const canConfigure = useLastKnownModuleAccess('dashboard.configure');
  const settingsRevision = useLiveData(service.settingsRevision$);

  const [settings, setSettings] = useState<TaskReportSettings | null>(null);
  const [settingsSettled, setSettingsSettled] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [preset, setPreset] = useState<RangePreset | null>(30);
  const [custom, setCustom] = useState<DayRange | null>(null);
  const [assigneeId, setAssigneeId] = useState<string | null>(null);
  const [report, setReport] = useState<TaskReport | null>(null);
  const [names, setNames] = useState<ReadonlyMap<string, string>>(new Map());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const timezone =
    settings && isValidTimezone(settings.timezone)
      ? settings.timezone
      : browserTimezone();
  const range = useMemo(
    () =>
      preset === null && custom ? custom : presetRange(preset ?? 30, timezone),
    [custom, preset, timezone]
  );
  const person = canViewTeam ? assigneeId : null;

  useEffect(() => {
    const controller = new AbortController();
    service
      .getSettings(controller.signal)
      .then(value => {
        if (!controller.signal.aborted) setSettings(value);
      })
      // The report still works without them, in the browser's timezone.
      .catch(err => {
        if (!controller.signal.aborted) console.error(err);
      })
      .finally(() => {
        if (!controller.signal.aborted) setSettingsSettled(true);
      });
    return () => controller.abort();
  }, [service, settingsRevision]);

  // Never leave team figures on screen after the view changes to own only.
  useEffect(() => {
    setReport(null);
    setNames(new Map());
  }, [canViewTeam]);

  useEffect(() => {
    if (!settingsSettled) return;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    service
      .getReport(
        { ...rangeToInput(range, timezone), assigneeId: person },
        controller.signal
      )
      .then(value => {
        if (controller.signal.aborted) return;
        setReport(value);
        // A filtered report lists one person, so keep the names seen so far.
        setNames(
          old =>
            new Map([
              ...(person ? old : []),
              ...value.people.map(p => [p.userId, p.name] as const),
            ])
        );
      })
      .catch(err => {
        if (controller.signal.aborted) return;
        setReport(null);
        setError(errorText(err));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [
    canViewTeam,
    errorText,
    person,
    range,
    reloadKey,
    service,
    settings,
    settingsSettled,
    timezone,
  ]);

  const changeCustom = useCallback(
    (patch: Partial<DayRange>) => {
      const next = { ...range, ...patch };
      if (next.from > next.to) {
        // Move the other end along instead of asking for an empty range.
        if (patch.from) next.to = next.from;
        else next.from = next.to;
      }
      setCustom(next);
      setPreset(null);
    },
    [range]
  );

  const exportCsv = useCallback(() => {
    if (!report) return;
    const yes = t['com.affine.dashboard.yes']();
    const no = t['com.affine.dashboard.no']();
    downloadCsv(`task-report-${range.from}-to-${range.to}.csv`, [
      ...(canViewTeam
        ? [
            [
              t['com.affine.dashboard.person'](),
              t['com.affine.dashboard.open'](),
              t['com.affine.dashboard.closed'](),
              t['com.affine.dashboard.overdue'](),
              t['com.affine.dashboard.avg-close-hours'](),
              t['com.affine.dashboard.on-time-percent'](),
            ],
            ...report.people.map(p => [
              p.name,
              p.open,
              p.closed,
              p.overdue,
              p.avgCloseHours,
              p.onTimeRate == null ? null : p.onTimeRate * 100,
            ]),
            [],
          ]
        : []),
      [
        t['com.affine.dashboard.task'](),
        t['com.affine.dashboard.assignees'](),
        t['com.affine.dashboard.priority'](),
        t['com.affine.dashboard.previous-status'](),
        t['com.affine.dashboard.closed-on'](),
        t['com.affine.dashboard.hours-to-close'](),
        t['com.affine.dashboard.on-time'](),
        t['com.affine.dashboard.deleted'](),
      ],
      ...closedCardRows(report.closedCards, yes, no),
    ]);
  }, [canViewTeam, range, report, t]);

  const everyone = t['com.affine.dashboard.everyone']();
  const totals = report?.totals;

  return (
    <div className={styles.scroll}>
      <div className={styles.content}>
        <div className={styles.row}>
          {PRESETS.map(days => (
            <Button
              key={days}
              variant={preset === days ? 'primary' : 'secondary'}
              aria-pressed={preset === days}
              onClick={() => setPreset(days)}
            >
              {t['com.affine.dashboard.last-days']({ days: String(days) })}
            </Button>
          ))}
          <DayPickerButton
            label={t['com.affine.dashboard.from']()}
            value={range.from}
            onChange={from => changeCustom({ from })}
          />
          <DayPickerButton
            label={t['com.affine.dashboard.to']()}
            value={range.to}
            onChange={to => changeCustom({ to })}
          />
          {canViewTeam ? (
            <Menu
              items={
                <>
                  <MenuItem
                    selected={!assigneeId}
                    onSelect={() => setAssigneeId(null)}
                  >
                    {everyone}
                  </MenuItem>
                  {[...names].map(([id, name]) => (
                    <MenuItem
                      key={id}
                      selected={assigneeId === id}
                      onSelect={() => setAssigneeId(id)}
                    >
                      {name}
                    </MenuItem>
                  ))}
                </>
              }
            >
              <MenuTrigger style={{ width: 160 }}>
                {(assigneeId && names.get(assigneeId)) || everyone}
              </MenuTrigger>
            </Menu>
          ) : null}
          <div className={styles.spacer} />
          {canExport ? (
            <Button disabled={!report || loading} onClick={exportCsv}>
              {t['com.affine.dashboard.export']()}
            </Button>
          ) : null}
          {canConfigure && settings ? (
            <Button
              aria-expanded={settingsOpen}
              onClick={() => setSettingsOpen(open => !open)}
            >
              {t['com.affine.dashboard.settings']()}
            </Button>
          ) : null}
        </div>

        {canConfigure && settings && settingsOpen ? (
          // The key takes over a time zone that was changed elsewhere.
          <SettingsPanel
            key={JSON.stringify(settings)}
            settings={settings}
            onSaved={setSettings}
          />
        ) : null}

        {error ? (
          <div className={styles.row} role="alert">
            <span className={styles.error}>{error}</span>
            <Button onClick={() => setReloadKey(key => key + 1)}>
              {t['com.affine.dashboard.retry']()}
            </Button>
          </div>
        ) : null}
        {!report && loading ? <Loading size={24} /> : null}

        {report && totals ? (
          <>
            <div className={styles.secondary}>
              {report.trackedSince
                ? t['com.affine.dashboard.tracked-since']({
                    date: formatDay(report.trackedSince, timezone),
                  })
                : t['com.affine.dashboard.not-tracked']()}
            </div>
            <div className={clsx(styles.tiles, loading && styles.stale)}>
              {[
                [t['com.affine.dashboard.open'](), totals.open],
                [t['com.affine.dashboard.closed'](), totals.closed],
                [t['com.affine.dashboard.created'](), totals.created],
                [t['com.affine.dashboard.overdue'](), totals.overdue],
                ...(canViewTeam
                  ? [
                      [
                        t['com.affine.dashboard.unassigned'](),
                        totals.unassigned,
                      ],
                    ]
                  : []),
                [
                  t['com.affine.dashboard.avg-close'](),
                  formatHours(totals.avgCloseHours),
                ],
                [
                  t['com.affine.dashboard.on-time'](),
                  formatRate(totals.onTimeRate),
                ],
              ].map(([label, value]) => (
                <div key={label} className={styles.card}>
                  <div className={styles.secondary}>{label}</div>
                  <div className={styles.tileValue}>{value}</div>
                </div>
              ))}
            </div>
            <div className={styles.charts}>
              <DaysChart days={report.days} />
              <StatusChart statuses={report.statuses} />
            </div>
            {canViewTeam ? <PeopleTable people={report.people} /> : null}
            <ClosedCardsTable cards={report.closedCards} timezone={timezone} />
          </>
        ) : null}
      </div>
    </div>
  );
};

export const DashboardPage = () => {
  const t = useI18n();
  const canViewOwn = useLastKnownModuleAccess('dashboard.viewOwn');
  const canViewTeam = useLastKnownModuleAccess('dashboard.viewTeam');
  // Whoever may see the team's figures may see their own as well.
  const canView = canViewOwn || canViewTeam;
  const team = useService(TeamService);
  const status = useLiveData(team.status$);
  const title =
    canViewOwn && !canViewTeam
      ? t['com.affine.dashboard.my-tasks']()
      : t['com.affine.dashboard.title']();

  return (
    <>
      <ViewTitle title={title} />
      <ViewIcon icon="allDocs" />
      <ViewHeader>
        <Header left={<div className={styles.title}>{title}</div>} />
      </ViewHeader>
      <ViewBody>
        {canView ? (
          <Dashboard />
        ) : (
          <div className={styles.center}>
            {status === 'loading' ? (
              <Loading size={24} />
            ) : status !== 'ready' ? (
              <>
                <div className={styles.title}>
                  {t['com.affine.team-service.unavailable.title']()}
                </div>
                <div className={styles.secondary}>
                  {status === 'unavailable'
                    ? t['com.affine.team-service.unavailable.message']()
                    : t['com.affine.team-service.absent']()}
                </div>
                {status === 'unavailable' ? (
                  <Button onClick={team.refresh}>
                    {t['com.affine.dashboard.retry']()}
                  </Button>
                ) : null}
              </>
            ) : (
              <>
                <div className={styles.title}>
                  {t['com.affine.dashboard.no-access']()}
                </div>
                <div className={styles.secondary}>
                  {t['com.affine.dashboard.no-access-hint']()}
                </div>
              </>
            )}
          </div>
        )}
      </ViewBody>
    </>
  );
};

export const Component = () => <DashboardPage />;
