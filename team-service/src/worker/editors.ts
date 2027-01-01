/**
 * Who changed each board since it was last looked at. AFFiNE sends every change
 * of an open doc together with the signed-in person it came from.
 *
 * Only a complete list may be used: with one change missing, somebody else
 * would be blamed for it. When in doubt the answer is "unknown".
 */
export class EditorLog {
  private readonly docs = new Map<
    string,
    {
      /** Everything up to here is recorded. Unknown at first. */
      from?: number;
      changes: { at: number; editor?: string }[];
    }
  >();

  /** Call after opening the doc, before loading it. */
  opened(docId: string) {
    if (!this.docs.has(docId)) this.docs.set(docId, { changes: [] });
  }

  isOpen(docId: string) {
    return this.docs.has(docId);
  }

  add(docId: string, at: number, editor?: string) {
    this.docs.get(docId)?.changes.push({ at, editor });
  }

  /** Everything up to `clock` is recorded. From here on nothing is missed. */
  settled(docId: string, clock: number) {
    const doc = this.docs.get(docId);
    if (!doc) return;
    doc.from = Math.max(clock, doc.from ?? 0);
    doc.changes = doc.changes.filter(({ at }) => at > clock);
  }

  /** The newest change of each open doc, for `verify`. */
  newest() {
    return new Map(
      [...this.docs].map(([docId, { from, changes }]) => [
        docId,
        from === undefined
          ? undefined
          : changes.reduce((newest, { at }) => Math.max(newest, at), from),
      ])
    );
  }

  /**
   * After a moment in which changes may not have been announced. With `clock`
   * still at `newest` from before, there were none. Otherwise start over.
   */
  verify(docId: string, newest: number | undefined, clock?: number) {
    if (newest !== undefined && newest === clock) return;
    if (this.docs.delete(docId)) this.opened(docId);
  }

  close(docId: string) {
    this.docs.delete(docId);
  }

  /** Whether the change with this clock has not arrived here yet. */
  isBehind(docId: string, clock: number) {
    const doc = this.docs.get(docId);
    return (
      doc?.from !== undefined &&
      clock > doc.from &&
      !doc.changes.some(({ at }) => at >= clock)
    );
  }

  /** `[]` means unknown. */
  until(
    docId: string,
    clock: number,
    person = (editor: string, _at: number) => editor
  ): string[] {
    const doc = this.docs.get(docId);
    if (doc?.from === undefined || this.isBehind(docId, clock)) return [];
    const changes = doc.changes.filter(({ at }) => at <= clock);
    if (changes.some(({ editor }) => !editor)) return [];
    return [...new Set(changes.map(({ editor, at }) => person(editor!, at)))];
  }
}
