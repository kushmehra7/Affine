import { Button, Input, MenuItem } from '@affine/component';
import { MemberSearchService } from '@affine/core/modules/permissions';
import { Permission, WorkspaceMemberStatus } from '@affine/graphql';
import { useI18n } from '@affine/i18n';
import { useLiveData, useService } from '@toeverything/infra';
import { useEffect } from 'react';

import { useNoteMember } from './members';
import * as styles from './styles.css';

export const MemberPicker = ({
  excluded,
  includeOwner = false,
  onPick,
}: {
  excluded?: string[];
  includeOwner?: boolean;
  onPick: (userId: string) => void;
}) => {
  const t = useI18n();
  const search = useService(MemberSearchService);
  const noteMember = useNoteMember();
  const searchText = useLiveData(search.searchText$);
  const result = useLiveData(search.result$);
  const loading = useLiveData(search.isLoading$);
  const error = useLiveData(search.error$);
  const hasMore = useLiveData(search.hasMore$);

  useEffect(() => {
    search.search();
    return () => search.reset();
  }, [search]);

  // Owners always have access, so mostly there is nothing to set for them.
  const members = result.filter(
    member =>
      member.status === WorkspaceMemberStatus.Accepted &&
      (includeOwner || member.role !== Permission.Owner) &&
      !excluded?.includes(member.id)
  );

  return (
    <div className={styles.picker}>
      <Input
        autoFocus
        value={searchText}
        placeholder={t['com.affine.settings.workspace.access.search-members']()}
        onChange={value => search.search(value)}
        onKeyDown={event => event.stopPropagation()}
      />
      <div className={styles.pickerList}>
        {members.map(member => (
          <MenuItem
            key={member.id}
            onSelect={() => {
              noteMember(member.id);
              onPick(member.id);
            }}
          >
            {member.name || member.email}
          </MenuItem>
        ))}
        {!members.length && !loading && !hasMore && !error ? (
          <div className={styles.secondary}>
            {t['com.affine.settings.workspace.access.no-members']()}
          </div>
        ) : null}
        {error ? (
          <div className={styles.secondary} role="alert">
            {t['com.affine.settings.workspace.access.load-error']()}
          </div>
        ) : null}
        {loading ? (
          <div className={styles.secondary}>{t['Loading']()}</div>
        ) : null}
      </div>
      {error ? (
        <Button onClick={() => search.search(searchText)}>
          {t['com.affine.settings.workspace.access.retry']()}
        </Button>
      ) : hasMore && !loading ? (
        <Button onClick={() => search.loadMore()}>
          {t['com.affine.settings.workspace.access.load-more']()}
        </Button>
      ) : null}
    </div>
  );
};
