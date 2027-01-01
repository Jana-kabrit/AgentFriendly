/**
 * Trust Tier — the central classification assigned to every incoming request.
 *
 * The SDK assigns one tier per request, determined by the 4-signal detection pipeline
 * (Layer 0). All downstream layers read this tier from AgentContext to make decisions
 * about content format, access control, monetization, and analytics.
 *
 * Tier ordering (ascending trust/access):
 *   human < suspected-agent < known-agent < verified-agent
 */
export type TrustTier =
  /**
   * The request appears to come from a browser, or from a search or link-preview crawler
   * that must be served like one. No agent-specific processing applies.
   */
  | "human"
  /**
   * The request asks for markdown or has headers that no browser sends, but did not match
   * any UA database entry. May be a new agent, a script, or an automated testing tool.
   * Config option `proactiveMarkdown: "suspected"` enables markdown for this tier.
   */
  | "suspected-agent"
  /**
   * The User-Agent matched an entry in the @agent-friendly/ua-database, or the request
   * carries a valid delegation token. The identity is claimed, not proven.
   * Most agents fall into this tier. Markdown is served by default (config: "known").
   */
  | "known-agent"
  /**
   * The request carried a valid signature from a trusted operator (Web Bot Auth, RFC 9421)
   * or a valid Clawdentity token, so the operator's identity is proven. That is not a
   * permission: access rules, PII masking and prices still apply.
   */
  | "verified-agent";

/**
 * The signal source(s) that determined the trust tier.
 * A single request may satisfy multiple signals; all contributing signals are recorded.
 */
export type DetectionSignal =
  /** `Accept: text/markdown` or `Accept: application/agent+json` was present */
  | "accept-header"
  /** User-Agent matched an entry in the @agent-friendly/ua-database */
  | "ua-database"
  /** HTTP header heuristics: missing Accept-Language, no browser User-Agent, ... */
  | "header-heuristics"
  /** A valid delegation token (Layer 8) was presented */
  | "delegation-token"
  /** Web Bot Auth signature (RFC 9421) from a trusted operator was verified */
  | "rfc9421-signature"
  /** Clawdentity Agent Identity Token (AIT) verification passed */
  | "clawdentity-ait";

/** The result of the detection pipeline for a single request. */
export interface TierResolution {
  /** The resolved trust tier for this request. */
  readonly tier: TrustTier;
  /** All signals that contributed to the tier decision. */
  readonly signals: readonly DetectionSignal[];
  /**
   * Human-readable reason for the tier decision.
   * Included in debug headers (`X-AgentFriendly-Detection-Reason`) when debug mode is on.
   */
  readonly reason: string;
}
