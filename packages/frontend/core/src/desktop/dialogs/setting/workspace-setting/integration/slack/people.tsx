import { Avatar, Button, Menu, notify } from '@affine/component';
import { useAsyncCallback } from '@affine/core/components/hooks/affine-async-hooks';
import {
  type SlackMember,
  TeamService,
  useTeamData,
  useTeamErrorText,
} from '@affine/core/modules/team-service';
import { useI18n } from '@affine/i18n';
import { useService } from '@toeverything/infra';
import { useCallback, useState } from 'react';

import { MemberPicker } from '../../access/member-picker';
import { SlackLoadError, SlackLoading, SlackTextField } from './fields';
import * as styles from './setting-panel.css';

export const SlackPeople = ({
  canFetchDefault,
  canFetchChannel,
  canLink,
}: {
  /** From the saved summary channel. */
  canFetchDefault: boolean;
  /** From another channel, which only people who may change settings can do. */
  canFetchChannel: boolean;
  canLink: boolean;
}) => {
  const t = useI18n();
  const team = useService(TeamService);
  const errorText = useTeamErrorText();
  const [channel, setChannel] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [linking, setLinking] = useState(false);
  const {
    data: people,
    error,
    setData,
    reload,
  } = useTeamData(
    useCallback(
      (signal: AbortSignal) => team.api.getSlackMembers(signal),
      [team]
    )
  );

  const fetchPeople = useAsyncCallback(async () => {
    setSyncing(true);
    try {
      setData(await team.api.syncSlackMembers(channel.trim() || null));
    } catch (err) {
      notify.error({
        title: t['com.affine.integration.slack.people.fetch-error'](),
        message: errorText(err),
      });
    } finally {
      setSyncing(false);
    }
  }, [channel, errorText, setData, t, team]);

  const link = useAsyncCallback(
    async (userId: string, slackUserId: string | null) => {
      setLinking(true);
      try {
        await team.api.linkSlackMember(userId, slackUserId);
        setData(await team.api.getSlackMembers());
      } catch (err) {
        notify.error({
          title: t['com.affine.integration.slack.people.link-error'](),
          message: errorText(err),
        });
      } finally {
        setLinking(false);
      }
    },
    [errorText, setData, t, team]
  );

  const canFetch = channel.trim() ? canFetchChannel : canFetchDefault;

  return (
    <section className={styles.people}>
      <div>
        <h2 className={styles.sectionTitle}>
          {t['com.affine.integration.slack.people.title']()}
        </h2>
        <p className={styles.saved}>
          {t['com.affine.integration.slack.people.desc']()}
        </p>
      </div>
      {canFetchChannel ? (
        <SlackTextField
          name={t['com.affine.integration.slack.people.channel']()}
          desc={t['com.affine.integration.slack.people.channel.desc']()}
          placeholder="#daily-summary"
          value={channel}
          disabled={syncing}
          onChange={setChannel}
        />
      ) : null}
      <div className={styles.actions}>
        <Button
          onClick={fetchPeople}
          loading={syncing}
          disabled={!canFetch || syncing}
        >
          {t['com.affine.integration.slack.people.fetch']()}
        </Button>
      </div>
      {people ? (
        people.length ? (
          <ul className={styles.peopleList}>
            {people.map(person => (
              <SlackPerson
                key={person.slackUserId}
                person={person}
                canLink={canLink}
                disabled={linking}
                onLink={link}
              />
            ))}
          </ul>
        ) : (
          <p className={styles.saved}>
            {t['com.affine.integration.slack.people.empty']()}
          </p>
        )
      ) : error ? (
        <SlackLoadError error={error} onRetry={reload} />
      ) : (
        <SlackLoading />
      )}
    </section>
  );
};

const SlackPerson = ({
  person,
  canLink,
  disabled,
  onLink,
}: {
  person: SlackMember;
  canLink: boolean;
  disabled: boolean;
  onLink: (userId: string, slackUserId: string | null) => void;
}) => {
  const t = useI18n();
  const name = person.displayName || person.name;
  const { affineUserId, slackUserId } = person;
  return (
    <li className={styles.person}>
      <Avatar size={32} url={person.avatarUrl} name={name} />
      <div className={styles.personMain}>
        <div className={styles.personName}>{name}</div>
        <div className={styles.personMeta}>
          {[person.title, person.email].filter(Boolean).join(' · ')}
        </div>
      </div>
      <div className={styles.personMatch}>
        {affineUserId
          ? person.affineName || person.email || name
          : t['com.affine.integration.slack.people.unmatched']()}
      </div>
      {canLink ? (
        <>
          <Menu
            items={
              <MemberPicker
                includeOwner
                excluded={affineUserId ? [affineUserId] : []}
                onPick={userId => onLink(userId, slackUserId)}
              />
            }
          >
            <Button disabled={disabled}>
              {affineUserId
                ? t['com.affine.integration.slack.people.change-link']()
                : t['com.affine.integration.slack.people.link']()}
            </Button>
          </Menu>
          {/* A match by email cannot be removed, only replaced. */}
          {affineUserId && person.linked ? (
            <Button
              disabled={disabled}
              onClick={() => onLink(affineUserId, null)}
            >
              {t['com.affine.integration.slack.people.unlink']()}
            </Button>
          ) : null}
        </>
      ) : null}
    </li>
  );
};
