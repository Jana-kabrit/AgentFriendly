import type { DetectionSignal, TrustTier } from "./trust-tier.js";
import type { AgentCategory } from "@agent-friendly/ua-database";

/** Fields common to all event types. */
interface BaseEvent {
  /** Unique event ID, for deduplication in the storage backend. */
  readonly eventId: string;
  /** ISO 8601 timestamp when the event occurred. */
  readonly timestamp: string;
  /** ID of the request that produced this event. Also sent as a debug header. */
  readonly requestId: string;
  /** Trust tier of the request. */
  readonly tier: TrustTier;
  /** URL path of the request. */
  readonly path: string;
  /** HTTP method of the request. */
  readonly method: string;
  /** Response HTTP status code. */
  readonly statusCode: number;
  /** Time from receiving the request to producing the response, in milliseconds. */
  readonly responseTimeMs: number;
  /** Raw User-Agent string. */
  readonly userAgent: string;
  /** Agent name, operator and category from the UA database, if matched. */
  readonly agentName: string | null;
  readonly agentOperator: string | null;
  readonly agentCategory: AgentCategory | null;
  /** Detection signals that fired for the request. */
  readonly signals: readonly DetectionSignal[];
  /** Verified agent ID, if the agent proved its identity. */
  readonly verifiedAgentId: string | null;
  /** Tenant and session, if the request carried a delegation token. */
  readonly tenantId: string | null;
  readonly sessionId: string | null;
}

/** A response was served by the site. The most common event. */
export interface PageViewEvent extends BaseEvent {
  readonly type: "page-view";
  /** Estimated tokens of the markdown that was served, or null if none was. */
  readonly markdownTokens: number | null;
}

/** A person arrived through a link in an AI product. */
export interface LlmReferralEvent extends BaseEvent {
  readonly type: "llm-referral";
  /** Domain of the AI product, e.g. "perplexity.ai". */
  readonly referrerPlatform: string;
}

/** An agent used a tool endpoint. */
export interface ToolCallEvent extends BaseEvent {
  readonly type: "tool-call";
}

/** An agent was denied access by a policy. */
export interface AccessDeniedEvent extends BaseEvent {
  readonly type: "access-denied";
  readonly reason: string;
}

/** An agent exceeded the rate limit. */
export interface RateLimitedEvent extends BaseEvent {
  readonly type: "rate-limited";
}

/** An agent was asked to pay. */
export interface PaymentChallengedEvent extends BaseEvent {
  readonly type: "payment-challenged";
  readonly amountUsdc: number;
}

/** A payment was settled. */
export interface PaymentCompletedEvent extends BaseEvent {
  readonly type: "payment-completed";
  readonly amountUsdc: number;
  /** CAIP-2 network identifier. */
  readonly network: string;
}

export type AnalyticsEvent =
  | PageViewEvent
  | LlmReferralEvent
  | ToolCallEvent
  | AccessDeniedEvent
  | RateLimitedEvent
  | PaymentChallengedEvent
  | PaymentCompletedEvent;

export type AnalyticsEventType = AnalyticsEvent["type"];
