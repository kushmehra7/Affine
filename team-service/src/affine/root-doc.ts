import * as Y from 'yjs';

export interface PageInfo {
  title: string;
  trashed: boolean;
  createdAt: number | null;
}

/** The list of docs in a workspace, from the workspace's root doc. */
export class RootDoc {
  readonly pages = new Map<string, PageInfo>();
  private readonly toPageId = new Map<string, string>();
  private readonly toStorageId = new Map<string, string>();

  constructor(update: Uint8Array) {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, update);
    const pages = doc.getMap('meta').get('pages');
    const spaces = doc.getMap('spaces');
    if (pages instanceof Y.Array) {
      for (const page of pages) {
        if (!(page instanceof Y.Map)) continue;
        const id = page.get('id');
        if (typeof id !== 'string' || !id) continue;
        const title = page.get('title');
        const createdAt = page.get('createDate');
        this.pages.set(id, {
          title: typeof title === 'string' ? title : '',
          trashed: page.get('trash') === true,
          createdAt: typeof createdAt === 'number' ? createdAt : null,
        });
        // Old workspaces store a doc under another id than the page has.
        const sub = spaces.get(id);
        if (sub instanceof Y.Doc && sub.guid !== id) {
          this.toPageId.set(sub.guid, id);
          this.toStorageId.set(id, sub.guid);
        }
      }
    }
    doc.destroy();
  }

  pageId(storageId: string) {
    return this.toPageId.get(storageId) ?? storageId;
  }

  storageId(pageId: string) {
    return this.toStorageId.get(pageId) ?? pageId;
  }
}
