import { SLACK_INTEGRATION_SCROLL_ANCHOR } from '@affine/core/desktop/dialogs/setting/navigation-constants';
import { WorkspaceDialogService } from '@affine/core/modules/dialogs';
import { TeamService } from '@affine/core/modules/team-service';
import { useLiveData, useService } from '@toeverything/infra';
import { useCallback } from 'react';

/** Opens the page where names are matched with members, for those who may. */
export function useMatchNames(): (() => void) | null {
  const me = useLiveData(useService(TeamService).me$);
  const dialogs = useService(WorkspaceDialogService);
  const open = useCallback(() => {
    dialogs.open('setting', {
      activeTab: 'workspace:integrations',
      scrollAnchor: SLACK_INTEGRATION_SCROLL_ANCHOR,
    });
  }, [dialogs]);
  return me?.isServiceAdmin ? open : null;
}
