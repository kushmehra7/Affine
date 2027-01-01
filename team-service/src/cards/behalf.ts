const KEEP_MS = 10 * 60_000;

/**
 * Changes the bot made because a person asked for them in Slack. AFFiNE only
 * knows that it was the bot. The history, and the rule about protected fields,
 * need to know the person.
 */
export class OnBehalf {
  private readonly changes = new Map<
    string,
    { userId: string; notedAt: number }
  >();

  private key = (storageId: string, at: number) => `${storageId}:${at}`;

  /** `at` is the time AFFiNE gave the change. */
  note(storageId: string, at: number, userId: string) {
    const now = Date.now();
    for (const [key, { notedAt }] of this.changes)
      if (now - notedAt > KEEP_MS) this.changes.delete(key);
    this.changes.set(this.key(storageId, at), { userId, notedAt: now });
  }

  who(storageId: string, at: number): string | undefined {
    return this.changes.get(this.key(storageId, at))?.userId;
  }
}
