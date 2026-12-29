import type { AnalyticsAdapter } from "./adapter.js";
import type { AgentContext } from "../types/agent-context.js";
import type { AnalyticsEvent } from "../types/analytics-event.js";
import type { ResolvedConfig } from "../types/config.js";

/**
 * Layer 3 — Analytics Collector
 *
 * Buffers events and writes them in batches, so that no request waits for the storage
 * backend. A batch that cannot be written is dropped: losing analytics is acceptable,
 * slowing down or breaking the site is not.
 */

/** AI products that send visitors to the pages they cite. */
const LLM_REFERRER_DOMAINS = [
  "chatgpt.com",
  "chat.openai.com",
  "claude.ai",
  "perplexity.ai",
  "gemini.google.com",
  "copilot.microsoft.com",
  "you.com",
  "phind.com",
  "poe.com",
  "chat.mistral.ai",
  "grok.com",
  "meta.ai",
  "chat.deepseek.com",
];

/** The AI product a visitor came from, or null. */
export function detectLlmReferral(referer: string | undefined): string | null {
  if (!referer || !URL.canParse(referer)) return null;
  const { hostname } = new URL(referer);
  return (
    LLM_REFERRER_DOMAINS.find((domain) => hostname === domain || hostname.endsWith(`.${domain}`)) ??
    null
  );
}

/** The part of an event that describes what happened, without the request it belongs to. */
export type EventDetails = AnalyticsEvent extends infer Event
  ? Event extends AnalyticsEvent
    ? Omit<Event, keyof ReturnType<typeof requestFields>>
    : never
  : never;

/** The fields that every event takes from the request. */
function requestFields(
  context: AgentContext,
  statusCode: number,
): Omit<AnalyticsEvent & { type: "tool-call" }, "type"> {
  return {
    eventId: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    requestId: context.requestId,
    tier: context.tier,
    path: context.path,
    method: context.method,
    statusCode,
    responseTimeMs: Date.now() - Date.parse(context.receivedAt),
    userAgent: context.userAgent,
    agentName: context.matchedAgent?.agentName ?? null,
    agentOperator: context.matchedAgent?.operator ?? null,
    agentCategory: context.agentCategory,
    signals: context.signals,
    verifiedAgentId: context.verifiedIdentity?.agentId ?? null,
    tenantId: context.tenantContext?.tenantId ?? null,
    sessionId: context.tenantContext?.sessionId ?? null,
  };
}

export class AnalyticsCollector {
  private bufferedEvents: AnalyticsEvent[] = [];
  private flushTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly adapter: AnalyticsAdapter,
    private readonly config: Pick<
      ResolvedConfig["analytics"],
      "batchSize" | "flushIntervalMs" | "trackLlmReferrals"
    >,
  ) {}

  /** Record an event. */
  track(context: AgentContext, statusCode: number, details: EventDetails): void {
    this.bufferedEvents.push({
      ...requestFields(context, statusCode),
      ...details,
    } as AnalyticsEvent);
    if (this.bufferedEvents.length >= this.config.batchSize) void this.flush();
    else this.scheduleFlush();
  }

  /** Record a response served by the site, as a referral if an AI product sent the visitor. */
  trackResponse(context: AgentContext, statusCode: number, markdownTokens: number | null): void {
    const referrerPlatform =
      context.isAgent || !this.config.trackLlmReferrals
        ? null
        : detectLlmReferral(context.headers["referer"]);
    this.track(
      context,
      statusCode,
      referrerPlatform
        ? { type: "llm-referral", referrerPlatform }
        : { type: "page-view", markdownTokens },
    );
  }

  /**
   * Write all buffered events now. On platforms that stop the process after a response
   * (Workers, Edge), adapters pass the returned promise to `waitUntil`.
   */
  async flush(): Promise<void> {
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = null;
    if (this.bufferedEvents.length === 0) return;

    const events = this.bufferedEvents;
    this.bufferedEvents = [];
    try {
      await this.adapter.writeBatch(events);
    } catch (error) {
      console.warn(
        `[@agent-friendly/core] ${events.length} analytics events were lost: ${String(error)}`,
      );
    }
  }

  /** Write the remaining events and close the adapter. */
  async close(): Promise<void> {
    await this.flush();
    await this.adapter.close?.();
  }

  private scheduleFlush(): void {
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => void this.flush(), this.config.flushIntervalMs);
    // In Node.js, do not keep the process alive for this. Elsewhere the timer is a number.
    if (typeof this.flushTimer === "object") this.flushTimer.unref();
  }
}
