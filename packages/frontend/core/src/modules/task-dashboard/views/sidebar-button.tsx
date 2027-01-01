import { MenuLinkItem } from '@affine/core/modules/app-sidebar/views';
import { useModuleAccess } from '@affine/core/modules/module-access';
import { WorkbenchService } from '@affine/core/modules/workbench';
import { useI18n } from '@affine/i18n';
import { ChartPanelIcon } from '@blocksuite/icons/rc';
import { useLiveData, useService } from '@toeverything/infra';

export const DashboardButton = () => {
  const t = useI18n();
  const canViewOwn = useModuleAccess('dashboard.viewOwn');
  const canViewTeam = useModuleAccess('dashboard.viewTeam');
  const workbench = useService(WorkbenchService).workbench;
  const active = useLiveData(
    workbench.location$.selector(location => location.pathname === '/dashboard')
  );

  if (!canViewOwn && !canViewTeam) {
    return null;
  }

  return (
    <MenuLinkItem icon={<ChartPanelIcon />} active={active} to="/dashboard">
      <span data-testid="task-dashboard">
        {t['com.affine.dashboard.title']()}
      </span>
    </MenuLinkItem>
  );
};
