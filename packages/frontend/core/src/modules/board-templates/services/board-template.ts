import { Service } from '@toeverything/infra';
import { cssVarV2 } from '@toeverything/theme/v2';
import { nanoid } from 'nanoid';

import type { DocsService } from '../../doc';
import type { GuardService } from '../../permissions';
import { buildBoard } from '../build';
import type { BoardTemplate } from '../templates';
import { writeBoard } from '../write';

export class BoardTemplateService extends Service {
  constructor(
    private readonly docsService: DocsService,
    private readonly guardService: GuardService
  ) {
    super();
  }

  /** Creates a doc holding the board and returns its id. */
  async createBoard(template: BoardTemplate): Promise<string> {
    if (!(await this.guardService.can('Workspace_CreateDoc'))) {
      throw new Error('No permission to create docs in this workspace');
    }

    // Built first, so a bad template fails before any doc exists.
    const content = buildBoard(template, nanoid, color =>
      cssVarV2(`chip/label/${color}` as Parameters<typeof cssVarV2>[0])
    );

    const record = this.docsService.createDoc({
      title: template.name,
      primaryMode: 'page',
      skipInit: true,
    });

    try {
      const { doc, release } = this.docsService.open(record.id);
      try {
        writeBoard(doc.blockSuiteDoc, template.name, content);
      } finally {
        release();
      }
      record.setMeta({ title: template.name });
    } catch (error) {
      await record.deletePermanently().catch(() => record.moveToTrash());
      throw error;
    }
    return record.id;
  }
}
