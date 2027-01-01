import type { Framework } from '@toeverything/infra';

import { DocsService } from '../doc';
import { GuardService } from '../permissions';
import { WorkspaceScope } from '../workspace';
import { BoardTemplateService } from './services/board-template';

export { BoardTemplateService };

export const configureBoardTemplatesModule = (framework: Framework) => {
  framework
    .scope(WorkspaceScope)
    .service(BoardTemplateService, [DocsService, GuardService]);
};
