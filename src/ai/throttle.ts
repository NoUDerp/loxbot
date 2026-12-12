/**
 * A rolling-window counter: at most `limit` takes per key within `windowMs`.
 * In memory, so a restart resets it — the persistent dollar ceiling is what
 * bounds spend across restarts.
 */
export class RollingQuota {
  private readonly hits = new Map<string, number[]>();

  constructor(private readonly windowMs: number) {}

  /** Count one use for `key` if it's under `limit` in the current window; false if not. */
  tryTake(key: string, limit: number, now: number): boolean {
    const recent = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (recent.length >= limit) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(now);
    this.hits.set(key, recent);
    return true;
  }
}

export const HOUR_MS = 60 * 60_000;
