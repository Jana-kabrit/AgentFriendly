import type { AgentContext } from "../types/agent-context.js";
import type { AccessConfig } from "../types/config.js";

/**
 * Layer 4 — In-Memory Rate Limiter for Agent Requests
 *
 * A sliding-window limiter that keeps request timestamps per key in process memory. Each
 * instance of the application counts separately; put a shared limiter in front of the
 * application if you need one limit across instances.
 */
export class InMemoryRateLimiter {
  /** Request timestamps per key, least recently used key first. */
  private readonly timestampsByKey = new Map<string, number[]>();
  private readonly windowMs: number;

  constructor(
    private readonly maxRequests: number,
    windowSeconds: number = 60,
    /** Callers choose their keys, so the number of tracked keys has to be bounded. */
    private readonly maxTrackedKeys: number = 10_000,
  ) {
    this.windowMs = windowSeconds * 1000;
  }

  /** Record a request. Returns true if it is within the limit. */
  check(key: string): boolean {
    const now = Date.now();
    const timestamps = this.recentTimestamps(key, now);
    const isAllowed = timestamps.length < this.maxRequests;
    if (isAllowed) timestamps.push(now);

    // Re-inserting moves the key to the end, so the first key is the least recently used.
    this.timestampsByKey.delete(key);
    this.timestampsByKey.set(key, timestamps);
    if (this.timestampsByKey.size > this.maxTrackedKeys) {
      const [leastRecentlyUsedKey] = this.timestampsByKey.keys();
      if (leastRecentlyUsedKey !== undefined) this.timestampsByKey.delete(leastRecentlyUsedKey);
    }
    return isAllowed;
  }

  /** The number of requests made by a key in the current window. */
  getCount(key: string): number {
    return this.recentTimestamps(key, Date.now()).length;
  }

  /** Whole seconds until the key may make another request. 0 if it may do so now. */
  secondsUntilAllowed(key: string): number {
    const now = Date.now();
    const timestamps = this.recentTimestamps(key, now);
    const [oldestTimestamp] = timestamps;
    if (oldestTimestamp === undefined || timestamps.length < this.maxRequests) return 0;
    return Math.ceil((oldestTimestamp + this.windowMs - now) / 1000);
  }

  /** Forget all requests. */
  clear(): void {
    this.timestampsByKey.clear();
  }

  private recentTimestamps(key: string, now: number): number[] {
    const windowStart = now - this.windowMs;
    return (this.timestampsByKey.get(key) ?? []).filter((timestamp) => timestamp > windowStart);
  }
}

type RateLimitKeyStrategy = NonNullable<AccessConfig["rateLimit"]>["keyBy"];

/**
 * Derive the rate limit key for a request.
 *
 * - "identity" (default): the verified identity, otherwise the IP address. The name an
 *   unverified agent claims is not used, because anyone could use up its quota.
 * - "ip": always the IP address
 * - "ua": the User-Agent string
 */
export function getRateLimitKey(context: AgentContext, keyBy?: RateLimitKeyStrategy): string {
  const ipKey = `ip:${context.ip ?? "unknown"}`;
  switch (keyBy) {
    case "ip":
      return ipKey;
    case "ua":
      return `ua:${context.userAgent}`;
    default:
      return context.verifiedIdentity ? `identity:${context.verifiedIdentity.agentId}` : ipKey;
  }
}
