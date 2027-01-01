const MAX_ENTRIES = 5_000;

/** Short-lived answers. Failures are never kept and never hidden by old data. */
export class TtlCache<T> {
  private readonly entries = new Map<
    string,
    { expires: number; value: Promise<T> }
  >();

  constructor(private readonly ttlMs: number) {}

  get(key: string, load: () => Promise<T>): Promise<T> {
    const known = this.entries.get(key);
    if (known && known.expires > Date.now()) return known.value;
    const entry = { expires: Infinity, value: load() };
    this.entries.delete(key);
    this.entries.set(key, entry);
    entry.value.then(
      () => (entry.expires = Date.now() + this.ttlMs),
      () => {
        if (this.entries.get(key) === entry) this.entries.delete(key);
      }
    );
    // The oldest go first. A map keeps the order of insertion.
    for (const old of this.entries.keys()) {
      if (this.entries.size <= MAX_ENTRIES) break;
      this.entries.delete(old);
    }
    return entry.value;
  }
}
