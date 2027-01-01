import { Button, Checkbox, notify } from '@affine/component';
import { useAsyncCallback } from '@affine/core/components/hooks/affine-async-hooks';
import {
  type ModuleAction,
  TEAM_ROLES,
  TeamService,
  useTeamErrorText,
} from '@affine/core/modules/team-service';
import { useI18n } from '@affine/i18n';
import { useService } from '@toeverything/infra';
import { useState } from 'react';

import {
  type AccessDraft,
  addPerson,
  isSameDraft,
  OWNER_ROLE,
  removePerson,
  setRole,
  toDraft,
} from './draft';
import { People } from './people';
import * as styles from './styles.css';

export const ActionAccess = ({
  action,
  onSaved,
}: {
  action: ModuleAction;
  onSaved: (action: ModuleAction) => void;
}) => {
  const t = useI18n();
  const team = useService(TeamService);
  const errorText = useTeamErrorText();
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);
  // null means "no unsaved edits", so server changes show through.
  const [edited, setEdited] = useState<AccessDraft | null>(null);
  const saved = toDraft(action);
  const draft = edited ?? saved;
  const dirty = !isSameDraft(draft, saved);
  const busy = saving || resetting;

  const save = useAsyncCallback(async () => {
    setSaving(true);
    try {
      onSaved(await team.api.updateAccess(action.key, draft));
      setEdited(null);
      notify.success({
        title: t['com.affine.settings.workspace.access.saved'](),
      });
    } catch (error) {
      notify.error({
        title: t['com.affine.settings.workspace.access.save-error'](),
        message: errorText(error),
      });
    } finally {
      setSaving(false);
    }
  }, [action.key, draft, errorText, onSaved, t, team]);

  const resetToDefault = useAsyncCallback(async () => {
    setResetting(true);
    try {
      onSaved(await team.api.resetAccess(action.key));
      setEdited(null);
      notify.success({
        title: t['com.affine.settings.workspace.access.reset-done'](),
      });
    } catch (error) {
      notify.error({
        title: t['com.affine.settings.workspace.access.save-error'](),
        message: errorText(error),
      });
    } finally {
      setResetting(false);
    }
  }, [action.key, errorText, onSaved, t, team]);

  return (
    <div className={styles.action} data-testid={`module-access:${action.key}`}>
      <div>
        <div className={styles.actionTitle}>{action.label}</div>
        {action.description ? (
          <div className={styles.secondary}>{action.description}</div>
        ) : null}
      </div>
      <div className={styles.wrapRow}>
        {TEAM_ROLES.map(role => {
          const locked = role === OWNER_ROLE || busy;
          return (
            <Checkbox
              key={role}
              className={styles.role}
              name={`${action.key}:${role}`}
              label={t[`com.affine.settings.workspace.access.role.${role}`]()}
              checked={draft.allowedRoles.includes(role)}
              aria-checked={draft.allowedRoles.includes(role)}
              aria-disabled={locked}
              disabled={locked}
              onChange={(_, checked) => {
                if (!locked) setEdited(setRole(draft, role, checked));
              }}
            />
          );
        })}
      </div>
      <People
        label={t['com.affine.settings.workspace.access.allowed-people']()}
        userIds={draft.allowedUserIds}
        disabled={busy}
        onAdd={id => setEdited(addPerson(draft, 'allowedUserIds', id))}
        onRemove={id => setEdited(removePerson(draft, id))}
      />
      <People
        label={t['com.affine.settings.workspace.access.denied-people']()}
        userIds={draft.deniedUserIds}
        disabled={busy}
        onAdd={id => setEdited(addPerson(draft, 'deniedUserIds', id))}
        onRemove={id => setEdited(removePerson(draft, id))}
      />
      <div className={styles.actions}>
        <Button
          onClick={resetToDefault}
          loading={resetting}
          disabled={busy || (action.isDefault && !dirty)}
        >
          {t['com.affine.settings.workspace.access.reset']()}
        </Button>
        <Button
          variant="primary"
          onClick={save}
          loading={saving}
          disabled={busy || !dirty}
        >
          {t['Save']()}
        </Button>
      </div>
    </div>
  );
};
