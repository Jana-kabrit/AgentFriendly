import type { AnalyticsEvent } from "../types/analytics-event.js";

/**
 * Layer 3 — Analytics Storage
 *
 * Implement this interface to store events in a database of your choice.
 */
export interface AnalyticsAdapter {
  /** Store a batch of events. Events in a batch may come from different requests. */
  writeBatch(events: readonly AnalyticsEvent[]): Promise<void>;
  /** Release connections. Called by `AgentFriendlyMiddleware.close()`. */
  close?(): Promise<void>;
}

const REQUEST_TIMEOUT_MS = 10_000;

/** Sends each batch to an HTTP endpoint as `{ "events": [...] }`. */
export class WebhookAnalyticsAdapter implements AnalyticsAdapter {
  constructor(
    private readonly url: string,
    private readonly headers: Readonly<Record<string, string>> = {},
  ) {}

  async writeBatch(events: readonly AnalyticsEvent[]): Promise<void> {
    const response = await fetch(this.url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...this.headers },
      body: JSON.stringify({ events }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`${this.url} returned ${response.status}`);
  }
}
