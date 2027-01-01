import type {
  TaskReport,
  TaskReportDay,
} from '@affine/core/modules/task-dashboard/types';
import { useI18n } from '@affine/i18n';
import { cssVarV2 } from '@toeverything/theme/v2';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  type TooltipProps,
  XAxis,
  YAxis,
} from 'recharts';

import * as styles from './dashboard.css';

const Legend = ({ day }: { day?: TaskReportDay }) => {
  const t = useI18n();
  return (
    <div className={styles.row}>
      <span>
        <span className={styles.createdDot} aria-hidden />
        {t['com.affine.dashboard.created']()} {day?.created}
      </span>
      <span>
        <span className={styles.closedDot} aria-hidden />
        {t['com.affine.dashboard.closed']()} {day?.closed}
      </span>
    </div>
  );
};

const DayTooltip = ({ active, payload }: TooltipProps<number, string>) => {
  const day = payload?.[0]?.payload as TaskReportDay | undefined;
  if (!active || !day) return null;
  return (
    <div className={styles.tooltip}>
      <div>{day.date}</div>
      <Legend day={day} />
    </div>
  );
};

export const DaysChart = ({ days }: { days: TaskReportDay[] }) => {
  const t = useI18n();
  const tick = { fill: cssVarV2('text/secondary'), fontSize: 11 };
  return (
    <section className={styles.card}>
      <div className={styles.cardTitle}>
        {t['com.affine.dashboard.per-day']()}
      </div>
      <Legend />
      <div className={styles.chart}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={days} barGap={2} margin={{ top: 12, left: -24 }}>
            <CartesianGrid
              vertical={false}
              stroke={cssVarV2('layer/insideBorder/border')}
            />
            <XAxis
              dataKey="date"
              tick={tick}
              tickLine={false}
              axisLine={false}
              minTickGap={24}
              tickFormatter={(date: string) => date.slice(5)}
            />
            <YAxis
              allowDecimals={false}
              tick={tick}
              tickLine={false}
              axisLine={false}
            />
            <Tooltip
              content={<DayTooltip />}
              cursor={{ fill: cssVarV2('layer/background/hoverOverlay') }}
            />
            <Bar
              dataKey="created"
              fill={styles.createdColor}
              radius={[4, 4, 0, 0]}
              maxBarSize={16}
              isAnimationActive={false}
            />
            <Bar
              dataKey="closed"
              fill={styles.closedColor}
              radius={[4, 4, 0, 0]}
              maxBarSize={16}
              isAnimationActive={false}
            />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <details>
        <summary className={styles.secondary}>
          {t['com.affine.dashboard.show-table']()}
        </summary>
        <table className={styles.table}>
          <thead>
            <tr>
              <th className={styles.headCell}>
                {t['com.affine.dashboard.date']()}
              </th>
              <th className={styles.headCell}>
                {t['com.affine.dashboard.created']()}
              </th>
              <th className={styles.headCell}>
                {t['com.affine.dashboard.closed']()}
              </th>
            </tr>
          </thead>
          <tbody>
            {days.map(day => (
              <tr key={day.date}>
                <td className={styles.cell}>{day.date}</td>
                <td className={styles.cell}>{day.created}</td>
                <td className={styles.cell}>{day.closed}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
};

export const StatusChart = ({
  statuses,
}: {
  statuses: TaskReport['statuses'];
}) => {
  const t = useI18n();
  const max = Math.max(1, ...statuses.map(s => s.count));
  return (
    <section className={styles.card}>
      <div className={styles.cardTitle}>
        {t['com.affine.dashboard.by-status']()}
      </div>
      {statuses.length === 0 ? (
        <div className={styles.secondary}>
          {t['com.affine.dashboard.empty']()}
        </div>
      ) : null}
      {statuses.map(({ status, count }) => {
        const label = status || t['com.affine.dashboard.no-status']();
        return (
          <div
            key={status}
            className={styles.statusRow}
            title={`${label}: ${count}`}
          >
            <span className={styles.ellipsis}>{label}</span>
            <div>
              {count > 0 ? (
                <div
                  className={styles.bar}
                  style={{ width: `${(count / max) * 100}%` }}
                />
              ) : null}
            </div>
            <span className={styles.number}>{count}</span>
          </div>
        );
      })}
    </section>
  );
};
