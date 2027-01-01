import { GuardService } from '@affine/core/modules/permissions';
import { useLiveData, useService } from '@toeverything/infra';
import { useMemo } from 'react';

/**
 * Whether the user may edit the cards of boards in this doc and nothing else.
 * Use it together with `useGuard('Doc_Update', docId)`, which is false then.
 */
export const useCanEditCards = (docId: string) => {
  const guardService = useService(GuardService);
  return useLiveData(
    useMemo(() => guardService.canEditCards$(docId), [docId, guardService])
  );
};
