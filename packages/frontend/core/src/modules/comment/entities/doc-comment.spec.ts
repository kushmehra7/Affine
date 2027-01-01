/**
 * @vitest-environment happy-dom
 */
import { Framework, LiveData } from '@toeverything/infra';
import { describe, expect, test, vi } from 'vitest';

import { GlobalContextService } from '../../global-context';
import type { DocCommentContent } from '../types';
import { DocCommentEntity } from './doc-comment';
import { DocCommentStore } from './doc-comment-store';

const snapshot = { blocks: { props: {}, children: [] } };

function setup({ readonly = false, canUpdate = true } = {}) {
  let saved: { id: string; content: DocCommentContent }[] = [];
  const store = {
    createComment: vi.fn(async ({ content }) => {
      const comment = { id: 'c1', content, replies: [] };
      saved = [comment];
      return comment;
    }),
    updateComment: vi.fn(async (_id: string, { content }) => {
      saved = [{ id: 'c1', content }];
    }),
    listComments: async () => ({
      comments: saved,
      hasNextPage: false,
      startCursor: '',
      endCursor: '',
    }),
    dispose: () => {},
  };
  const framework = new Framework();
  framework.service(
    GlobalContextService,
    () =>
      ({
        globalContext: { docMode: { $: new LiveData('page') } },
        dispose: () => {},
      }) as any
  );
  framework.entity(DocCommentStore, () => store as any);
  framework.entity(
    DocCommentEntity,
    () =>
      new DocCommentEntity(
        {
          createStore: async () => ({}),
          getSnapshot: () => snapshot,
        } as any,
        { title$: () => new LiveData('') } as any,
        { can$: () => new LiveData(canUpdate) } as any
      )
  );
  const entity = framework.provider().createEntity(DocCommentEntity, {
    docId: 'doc',
    std: {
      store: { readonly },
      get: () => ({ getCommentsInEditor: () => [] }),
    } as any,
  });
  const added = vi.fn();
  entity.onCommentAdded(added);
  return { entity, store, added };
}

const selections = [{}] as any[];

describe('DocCommentEntity highlight', () => {
  test('an editor leaves a highlight in the doc', async () => {
    const { entity, store, added } = setup();
    await entity.commitComment(await entity.addComment(selections, 'quote'));

    const { content } = store.createComment.mock.calls[0][0];
    expect(content.preview).toBe('quote');
    expect(content).not.toHaveProperty('unanchored');
    expect(added).toHaveBeenCalledWith('c1', selections);
  });

  test.each([
    { name: 'a readonly doc', readonly: true, canUpdate: true },
    { name: 'no edit permission', readonly: false, canUpdate: false },
  ])('$name keeps the quote and never asks for a mark', async options => {
    const { entity, store, added } = setup(options);
    await entity.commitComment(await entity.addComment(selections, 'quote'));

    expect(store.createComment.mock.calls[0][0].content).toMatchObject({
      preview: 'quote',
      unanchored: true,
    });
    expect(added).toHaveBeenCalledWith('c1', []);
  });

  test('editing the text keeps the quote and the note about the mark', async () => {
    const { entity, store } = setup({ readonly: true });
    await entity.commitComment(await entity.addComment([], 'quote'));

    await entity.updateComment('c1', { snapshot: snapshot as any });

    expect(store.updateComment.mock.calls[0][1].content).toMatchObject({
      mode: 'page',
      preview: 'quote',
      unanchored: true,
    });
  });
});
