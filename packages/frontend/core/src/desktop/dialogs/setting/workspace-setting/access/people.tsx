import { Button, IconButton, Menu } from '@affine/component';
import { PublicUserService } from '@affine/core/modules/cloud';
import { useI18n } from '@affine/i18n';
import { CloseIcon } from '@blocksuite/icons/rc';
import { useLiveData, useService } from '@toeverything/infra';
import { useEffect, useMemo } from 'react';

import { MemberPicker } from './member-picker';
import { useHasLeft } from './members';
import * as styles from './styles.css';

export const Person = ({
  userId,
  disabled,
  onRemove,
}: {
  userId: string;
  disabled?: boolean;
  onRemove?: (userId: string) => void;
}) => {
  const t = useI18n();
  const users = useService(PublicUserService);
  const hasLeft = useHasLeft(userId);
  const user = useLiveData(
    useMemo(() => users.publicUser$(userId), [users, userId])
  );

  useEffect(() => {
    users.revalidate(userId);
  }, [users, userId]);

  const name =
    (user && !user.removed && user.name) ||
    t['com.affine.settings.workspace.access.unknown-user']();

  return (
    <span className={styles.person} title={userId}>
      {name}
      {hasLeft
        ? ` (${t['com.affine.settings.workspace.access.left']()})`
        : null}
      {onRemove ? (
        <IconButton
          size="14"
          disabled={disabled}
          aria-label={`${t['com.affine.settings.workspace.access.remove-person']()} ${name}`}
          onClick={() => onRemove(userId)}
        >
          <CloseIcon />
        </IconButton>
      ) : null}
    </span>
  );
};

export const People = ({
  label,
  hideLabel = false,
  userIds,
  disabled,
  readonly = false,
  onAdd,
  onRemove,
}: {
  label: string;
  hideLabel?: boolean;
  userIds: string[];
  disabled: boolean;
  readonly?: boolean;
  onAdd: (userId: string) => void;
  onRemove: (userId: string) => void;
}) => {
  const t = useI18n();
  return (
    <div className={styles.wrapRow} role="group" aria-label={label}>
      {hideLabel ? null : <span className={styles.secondary}>{label}</span>}
      {userIds.map(userId => (
        <Person
          key={userId}
          userId={userId}
          disabled={disabled}
          onRemove={readonly ? undefined : onRemove}
        />
      ))}
      {readonly ? (
        userIds.length ? null : (
          <span className={styles.secondary}>
            {t['com.affine.settings.workspace.access.nobody']()}
          </span>
        )
      ) : (
        <Menu items={<MemberPicker excluded={userIds} onPick={onAdd} />}>
          <Button disabled={disabled}>
            {t['com.affine.settings.workspace.access.add-person']()}
          </Button>
        </Menu>
      )}
    </div>
  );
};
