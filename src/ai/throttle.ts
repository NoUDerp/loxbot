/**
 * A rolling-window counter: at most `limit` takes per key within `windowMs`.
 * In memory, so a restart resets it — the persistent dollar ceiling is what
 * bounds spend across restarts.
 */
export class RollingQuota {
  private readonly hits = new Map<string, number[]>();

  constructor(private readonly windowMs: number) {}

  private recent(key: string, now: number): number[] {
    const recent = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (recent.length) this.hits.set(key, recent);
    else this.hits.delete(key);
    return recent;
  }

  /** Whether `key` is under `limit` in the current window, without counting a use. */
  canTake(key: string, limit: number, now: number): boolean {
    return this.recent(key, now).length < limit;
  }

  /** Count one use for `key` if it's under `limit` in the current window; false if not. */
  tryTake(key: string, limit: number, now: number): boolean {
    const recent = this.recent(key, now);
    if (recent.length >= limit) return false;
    recent.push(now);
    this.hits.set(key, recent);
    return true;
  }
}

export const HOUR_MS = 60 * 60_000;
