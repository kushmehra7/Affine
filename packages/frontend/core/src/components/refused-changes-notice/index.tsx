import { Button, notify, useConfirmModal } from '@affine/component';
import { WorkspaceService } from '@affine/core/modules/workspace';
import { useI18n } from '@affine/i18n';
import { LiveData, useLiveData, useService } from '@toeverything/infra';
import { useCallback, useMemo } from 'react';

import * as styles from './index.css';

/**
 * Shown when the server refuses the local changes of a doc. Syncing of the doc
 * is paused then, so the changes exist on this device only.
 */
export const RefusedChangesNotice = ({ docId }: { docId: string }) => {
  const t = useI18n();
  const engine = useService(WorkspaceService).workspace.engine.doc;
  const { openConfirmModal } = useConfirmModal();
  const state = useLiveData(
    useMemo(() => LiveData.from(engine.docState$(docId), null), [docId, engine])
  );

  const discard = useCallback(() => {
    openConfirmModal({
      title: t['com.affine.refused-changes.discard'](),
      description: t['com.affine.refused-changes.confirm'](),
      confirmText: t['com.affine.refused-changes.discard'](),
      confirmButtonOptions: { variant: 'error' },
      onConfirm: async () => {
        try {
          await engine.discardLocalChanges(docId);
          // the open editor still holds the discarded changes
          window.location.reload();
        } catch (error) {
          console.error('Failed to discard refused changes', error);
          notify.error({
            title: t['com.affine.refused-changes.failed'](),
          });
        }
      },
    });
  }, [docId, engine, openConfirmModal, t]);

  if (state?.syncErrorName !== 'DOC_ACTION_DENIED') {
    return null;
  }

  return (
    <div
      className={styles.notice}
      role="alert"
      data-testid="refused-changes-notice"
    >
      <span className={styles.message}>
        {t['com.affine.refused-changes.message']()}
      </span>
      <Button onClick={discard}>
        {t['com.affine.refused-changes.discard']()}
      </Button>
    </div>
  );
};
