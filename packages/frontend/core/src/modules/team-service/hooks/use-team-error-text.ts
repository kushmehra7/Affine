import { useI18n } from '@affine/i18n';
import { useCallback } from 'react';

import { TeamServiceError } from '../error';

/** What to tell people about a failed request to the team service. */
export function useTeamErrorText() {
  const t = useI18n();
  return useCallback(
    (error: unknown) =>
      error instanceof TeamServiceError && error.problem === 'refused'
        ? error.message
        : t['com.affine.team-service.unavailable.message'](),
    [t]
  );
}
