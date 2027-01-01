import { ModuleAccessService } from '@affine/core/modules/module-access';
import { TeamService } from '@affine/core/modules/team-service';
import { LiveData, useLiveData, useService } from '@toeverything/infra';
import { useMemo } from 'react';

/**
 * The cards that need our team service and that this person may use. None while
 * it is missing or down, except the one that is open: it shows the problem
 * itself and keeps what was typed.
 */
export function useTeamIntegrations(
  opened: string | null
): ReadonlySet<string> {
  const team = useService(TeamService);
  const access = useService(ModuleAccessService);
  return useLiveData(
    useMemo(
      () =>
        LiveData.computed(get => {
          const ready = get(team.isReady$);
          const may = (key: string) => get(access.lastKnown(key));
          const cards = new Map([
            [
              'slack',
              may('slack.configure') ||
                may('slack.viewPeople') ||
                // The names on boards are here as well.
                !!get(team.me$)?.isServiceAdmin,
            ],
            ['slack-personal', may('slack.personal')],
            // Everybody can always see and revoke their own tokens.
            ['task-assistant', get(team.me$) !== null],
          ]);
          return new Set(
            [...cards]
              .filter(([id, allowed]) => allowed && (ready || id === opened))
              .map(([id]) => id)
          );
        }),
      [access, opened, team]
    )
  );
}
