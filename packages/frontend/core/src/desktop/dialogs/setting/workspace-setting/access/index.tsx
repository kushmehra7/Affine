import { Button, Skeleton } from '@affine/component';
import { SettingHeader } from '@affine/component/setting-components';
import {
  type ModuleAction,
  TeamService,
  useTeamData,
  useTeamErrorText,
} from '@affine/core/modules/team-service';
import { useI18n } from '@affine/i18n';
import { useLiveData, useService } from '@toeverything/infra';
import { useCallback } from 'react';

import { ActionAccess } from './action-access';
import { MembersProvider } from './members';
import { PeopleList } from './people-list';
import { ProtectedFieldsSetting } from './protected-fields';
import * as styles from './styles.css';
import { ViewOnlyPeople } from './view-only';

export const AccessControlSetting = () => {
  const t = useI18n();
  const team = useService(TeamService);
  const status = useLiveData(team.status$);
  // The last answer: a short outage must not throw away unsaved edits.
  const me = useLiveData(team.me$);

  return (
    <>
      <SettingHeader
        title={t['com.affine.settings.workspace.access.title']()}
        subtitle={t['com.affine.settings.workspace.access.description']()}
      />
      {me?.isServiceAdmin ? (
        <MembersProvider>
          <div className={styles.stack}>
            <PeopleList
              list="admins"
              title={t['com.affine.settings.workspace.access.admins.title']()}
              description={t[
                me.isOwner
                  ? 'com.affine.settings.workspace.access.admins.description'
                  : 'com.affine.settings.workspace.access.admins.owner-only'
              ]()}
              canEdit={me.isOwner}
            />
            <PeopleList
              list="tasks-only"
              title={t[
                'com.affine.settings.workspace.access.tasks-only.title'
              ]()}
              description={t[
                'com.affine.settings.workspace.access.tasks-only.description'
              ]()}
              canEdit
            />
            {me.isOwner ? <ViewOnlyPeople /> : null}
            <ProtectedFieldsSetting />
            <ModuleList />
          </div>
        </MembersProvider>
      ) : status === 'loading' ? (
        <div className={styles.stack} aria-busy="true">
          <Skeleton height={120} />
          <Skeleton height={120} />
        </div>
      ) : (
        <div className={styles.message}>
          {status === 'ready'
            ? t['com.affine.settings.workspace.access.forbidden']()
            : status === 'unavailable'
              ? t['com.affine.team-service.unavailable.message']()
              : t['com.affine.team-service.absent']()}
          {status === 'unavailable' ? (
            <Button onClick={team.refresh}>
              {t['com.affine.settings.workspace.access.retry']()}
            </Button>
          ) : null}
        </div>
      )}
    </>
  );
};

const ModuleList = () => {
  const t = useI18n();
  const team = useService(TeamService);
  const errorText = useTeamErrorText();
  const { data, error, setData, reload } = useTeamData(
    useCallback((signal: AbortSignal) => team.api.getAccess(signal), [team])
  );

  const onSaved = useCallback(
    (saved: ModuleAction) => {
      setData(
        current =>
          current &&
          current.map(module => ({
            ...module,
            actions: module.actions.map(action =>
              action.key === saved.key ? saved : action
            ),
          }))
      );
      team.refresh();
    },
    [setData, team]
  );

  if (!data) {
    return error ? (
      <div className={styles.message} role="alert">
        {t['com.affine.settings.workspace.access.load-error']()}{' '}
        {errorText(error)}
        <Button onClick={reload}>
          {t['com.affine.settings.workspace.access.retry']()}
        </Button>
      </div>
    ) : (
      <Skeleton height={120} />
    );
  }

  return data.length ? (
    data.map(module => (
      <section key={module.module} className={styles.module}>
        <div className={styles.moduleTitle}>{module.label}</div>
        {module.actions.map(action => (
          <ActionAccess key={action.key} action={action} onSaved={onSaved} />
        ))}
      </section>
    ))
  ) : (
    <div className={styles.message}>
      {t['com.affine.settings.workspace.access.empty']()}
    </div>
  );
};
