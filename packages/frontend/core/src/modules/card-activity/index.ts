export { CardActivityService } from './services/card-activity';

import type { CardActivityProvider } from '@blocksuite/affine/blocks/database';
import type { Framework, FrameworkProvider } from '@toeverything/infra';

import { TeamService } from '../team-service';
import { WorkspaceScope } from '../workspace';
import { createCardActivityProvider } from './provider';
import { CardActivityService } from './services/card-activity';

export function configureCardActivityModule(framework: Framework) {
  framework.scope(WorkspaceScope).service(CardActivityService, [TeamService]);
}

// One per open workspace, shared by all its boards.
const providers = new WeakMap<CardActivityService, CardActivityProvider>();

/** Comments, history and protected fields of cards, for the editor. */
export const getCardActivityProvider = (
  framework: FrameworkProvider
): CardActivityProvider => {
  const service = framework.get(CardActivityService);
  let provider = providers.get(service);
  if (!provider) {
    provider = createCardActivityProvider(service);
    providers.set(service, provider);
  }
  return provider;
};
