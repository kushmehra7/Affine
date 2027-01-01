import { Avatar, Button } from '@affine/component';
import type {
  TaskReportClosedCard,
  TaskReportPerson,
} from '@affine/core/modules/task-dashboard/types';
import {
  EMPTY_VALUE,
  formatDay,
  formatHours,
  formatRate,
  type PersonSortKey,
  sortPeople,
} from '@affine/core/modules/task-dashboard/utils/report';
import { WorkbenchLink } from '@affine/core/modules/workbench';
import { useI18n } from '@affine/i18n';
import { useMemo, useState } from 'react';

import * as styles from './dashboard.css';
import { useMatchNames } from './use-match-names';

export const PeopleTable = ({ people }: { people: TaskReportPerson[] }) => {
  const t = useI18n();
  const matchNames = useMatchNames();
  const [sort, setSort] = useState<{ key: PersonSortKey; desc: boolean }>({
    key: 'closed',
    desc: true,
  });
  const sorted = useMemo(
    () => sortPeople(people, sort.key, sort.desc),
    [people, sort]
  );
  const columns: [PersonSortKey, string][] = [
    ['name', t['com.affine.dashboard.person']()],
    ['open', t['com.affine.dashboard.open']()],
    ['closed', t['com.affine.dashboard.closed']()],
    ['overdue', t['com.affine.dashboard.overdue']()],
    ['avgCloseHours', t['com.affine.dashboard.avg-close']()],
    ['onTimeRate', t['com.affine.dashboard.on-time']()],
  ];

  return (
    <section className={styles.card}>
      <div className={styles.cardTitle}>
        {t['com.affine.dashboard.people']()}
      </div>
      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead>
            <tr>
              {columns.map(([key, label]) => {
                const active = sort.key === key;
                return (
                  <th
                    key={key}
                    className={styles.headCell}
                    style={{ textAlign: key === 'name' ? 'left' : 'right' }}
                    aria-sort={
                      active ? (sort.desc ? 'descending' : 'ascending') : 'none'
                    }
                  >
                    <button
                      type="button"
                      className={styles.sortButton}
                      onClick={() =>
                        setSort({
                          key,
                          desc: active ? !sort.desc : key !== 'name',
                        })
                      }
                    >
                      {label} {active ? (sort.desc ? '↓' : '↑') : ''}
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {sorted.map(person => (
              <tr key={person.userId}>
                <td className={styles.cell}>
                  <div className={styles.person}>
                    {person.matched ? (
                      <Avatar
                        size={20}
                        url={person.avatarUrl}
                        name={person.name}
                        colorfulFallback
                      />
                    ) : null}
                    {person.name}
                  </div>
                </td>
                <td className={styles.numberCell}>{person.open}</td>
                <td className={styles.numberCell}>{person.closed}</td>
                <td className={styles.numberCell}>{person.overdue}</td>
                <td className={styles.numberCell}>
                  {formatHours(person.avgCloseHours)}
                </td>
                <td className={styles.numberCell}>
                  {formatRate(person.onTimeRate)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {matchNames && people.some(({ matched }) => !matched) ? (
        <div className={styles.row}>
          <span className={styles.secondary}>
            {t['com.affine.dashboard.unmatched']()}
          </span>
          <Button onClick={matchNames}>
            {t['com.affine.dashboard.match-names']()}
          </Button>
        </div>
      ) : null}
      {people.length === 0 ? (
        <div className={styles.secondary}>
          {t['com.affine.dashboard.empty']()}
        </div>
      ) : null}
    </section>
  );
};

export const ClosedCardsTable = ({
  cards,
  timezone,
}: {
  cards: TaskReportClosedCard[];
  timezone: string;
}) => {
  const t = useI18n();
  return (
    <section className={styles.card}>
      <div className={styles.cardTitle}>
        {t['com.affine.dashboard.closing-report']()}
      </div>
      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead>
            <tr>
              {[
                t['com.affine.dashboard.task'](),
                t['com.affine.dashboard.assignees'](),
                t['com.affine.dashboard.priority'](),
                t['com.affine.dashboard.previous-status'](),
                t['com.affine.dashboard.closed-on'](),
                t['com.affine.dashboard.time-to-close'](),
                t['com.affine.dashboard.on-time'](),
              ].map(label => (
                <th key={label} className={styles.headCell}>
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {cards.map(card => (
              <tr key={`${card.docId}:${card.cardId}`}>
                <td className={styles.cell}>
                  <WorkbenchLink to={`/${card.docId}`}>
                    {card.title || t['Untitled']()}
                  </WorkbenchLink>
                  {card.deleted ? (
                    <span className={styles.secondary}>
                      {' '}
                      ({t['com.affine.dashboard.deleted']()})
                    </span>
                  ) : null}
                </td>
                <td className={styles.cell}>
                  {card.assigneeNames.join(', ') || EMPTY_VALUE}
                </td>
                <td className={styles.cell}>{card.priority ?? EMPTY_VALUE}</td>
                <td className={styles.cell}>
                  {card.previousStatus ?? EMPTY_VALUE}
                </td>
                <td className={styles.cell}>
                  {formatDay(card.closedAt, timezone)}
                </td>
                <td className={styles.cell}>{formatHours(card.closeHours)}</td>
                <td className={styles.cell}>
                  {card.onTime == null
                    ? EMPTY_VALUE
                    : card.onTime
                      ? t['com.affine.dashboard.yes']()
                      : t['com.affine.dashboard.no']()}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {cards.length === 0 ? (
        <div className={styles.secondary}>
          {t['com.affine.dashboard.no-closed']()}
        </div>
      ) : null}
    </section>
  );
};
