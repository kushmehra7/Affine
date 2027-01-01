import type { BlockStdScope } from '@blocksuite/affine/std';
import type { ExtensionType } from '@blocksuite/affine/store';
import { createIdentifier } from '@blocksuite/global/di';

const CanCreateDocIdentifier = createIdentifier<() => boolean>(
  'AffineAICanCreateDoc'
);

/** Tells the AI actions whether the user may create docs in the workspace. */
export const CanCreateDocExtension = (
  canCreateDoc: () => boolean
): ExtensionType => ({
  setup: di => {
    di.addImpl(CanCreateDocIdentifier, () => canCreateDoc);
  },
});

export const canCreateDoc = (std: BlockStdScope) =>
  std.getOptional(CanCreateDocIdentifier)?.() ?? true;
