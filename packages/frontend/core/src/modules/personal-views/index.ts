import type { PersonalViewProvider } from '@blocksuite/affine/blocks/database';
import type { FrameworkProvider } from '@toeverything/infra';

import { WorkspaceDBService } from '../db';
import { createPersonalViewRecords } from './records';
import { createPersonalViewProvider } from './store';

// One per open workspace, because it listens to the user's records.
const providers = new WeakMap<WorkspaceDBService, PersonalViewProvider>();

/** "Only me" views of databases, for the editor. */
export const getPersonalViewProvider = (
  framework: FrameworkProvider
): PersonalViewProvider => {
  const db = framework.get(WorkspaceDBService);
  let provider = providers.get(db);
  if (!provider) {
    provider = createPersonalViewProvider(createPersonalViewRecords(framework));
    providers.set(db, provider);
  }
  return provider;
};
