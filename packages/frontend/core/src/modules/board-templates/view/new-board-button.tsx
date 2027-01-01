import { IconButton, Modal, notify } from '@affine/component';
import { useGuard } from '@affine/core/components/guard';
import { useAsyncCallback } from '@affine/core/components/hooks/affine-async-hooks';
import { WorkbenchService } from '@affine/core/modules/workbench';
import { useI18n } from '@affine/i18n';
import { DatabaseKanbanViewIcon } from '@blocksuite/icons/rc';
import { useService } from '@toeverything/infra';
import { useCallback, useState } from 'react';

import { BoardTemplateService } from '../services/board-template';
import { BOARD_TEMPLATES, type BoardTemplate } from '../templates';
import * as styles from './styles.css';

export const NewBoardFromTemplateButton = ({
  className,
}: {
  className?: string;
}) => {
  const t = useI18n();
  const canCreateDoc = useGuard('Workspace_CreateDoc');
  const boardTemplateService = useService(BoardTemplateService);
  const workbench = useService(WorkbenchService).workbench;
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);

  const openPicker = useCallback(() => setOpen(true), []);
  const create = useAsyncCallback(
    async (template: BoardTemplate) => {
      setCreating(true);
      try {
        const docId = await boardTemplateService.createBoard(template);
        setOpen(false);
        workbench.openDoc(docId);
      } catch (error) {
        console.error('Failed to create board from template', error);
        notify.error({ title: t['com.affine.board-templates.error']() });
      } finally {
        setCreating(false);
      }
    },
    [boardTemplateService, t, workbench]
  );

  if (!canCreateDoc) return null;

  return (
    <>
      <IconButton
        tooltip={t['com.affine.board-templates.title']()}
        tooltipOptions={{ side: 'bottom' }}
        aria-label={t['com.affine.board-templates.title']()}
        data-testid="sidebar-new-board-from-template"
        className={className}
        size={16}
        onClick={openPicker}
      >
        <DatabaseKanbanViewIcon />
      </IconButton>
      <Modal
        open={open}
        onOpenChange={setOpen}
        width={760}
        title={t['com.affine.board-templates.title']()}
        description={t['com.affine.board-templates.description']()}
      >
        <div className={styles.grid}>
          {BOARD_TEMPLATES.map(template => (
            <button
              key={template.id}
              type="button"
              className={styles.card}
              disabled={creating}
              data-testid={`board-template-${template.id}`}
              onClick={() => create(template)}
            >
              <span className={styles.name}>{template.name}</span>
              <span className={styles.description}>{template.description}</span>
            </button>
          ))}
        </div>
      </Modal>
    </>
  );
};
