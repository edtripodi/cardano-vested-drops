const WINDOW_MS = 60_000;

export type Verdict = { allowed: true } | { allowed: false; retryAfterSeconds: number };

/**
 * A fixed window per client, in memory. The table never holds more than
 * `maxClients`: when it is full it drops the clients whose window is over, and
 * then the one that has waited longest.
 */
export class RateLimiter {
  private readonly windows = new Map<string, { start: number; count: number }>();

  constructor(
    private readonly perMinute: number,
    private readonly now: () => number,
    private readonly maxClients: number,
  ) {}

  get size(): number {
    return this.windows.size;
  }

  check(client: string): Verdict {
    const now = this.now();
    let window = this.windows.get(client);
    if (window === undefined || now - window.start >= WINDOW_MS) {
      this.windows.delete(client);
      this.makeRoom(now);
      window = { start: now, count: 0 };
      this.windows.set(client, window);
    }
    if (window.count >= this.perMinute) {
      return { allowed: false, retryAfterSeconds: Math.ceil((window.start + WINDOW_MS - now) / 1000) };
    }
    window.count++;
    return { allowed: true };
  }

  private makeRoom(now: number): void {
    if (this.windows.size < this.maxClients) return;
    for (const [client, window] of this.windows) if (now - window.start >= WINDOW_MS) this.windows.delete(client);
    while (this.windows.size >= this.maxClients) {
      const oldest = this.windows.keys().next();
      if (oldest.done) return;
      this.windows.delete(oldest.value);
    }
  }
}

/**
 * Who is asking. `X-Forwarded-For` can be written by the client, so it is read
 * only behind a proxy the operator trusts, and then its last value: the one that
 * proxy appended, not the ones before it.
 */
export function clientAddress(socket: string, forwardedFor: string | undefined, trustedProxy: boolean): string {
  if (!trustedProxy || forwardedFor === undefined) return socket;
  const last = forwardedFor.split(",").map((part) => part.trim()).filter((part) => part !== "").at(-1);
  return last ?? socket;
}
