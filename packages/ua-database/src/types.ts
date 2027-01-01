/**
 * The category of an automated client, determining how it should be treated in
 * access control and monetization policies.
 */
export type AgentCategory =
  /** Ingests content for model training. No attribution. Block these to prevent training on your content. */
  | "training-crawler"
  /** Fetches content for real-time AI search citations. Drives referral traffic. */
  | "search-bot"
  /** Acts on behalf of a user to complete tasks. */
  | "interactive-agent"
  /** A browser driven by an AI agent. */
  | "browser-agent"
  /**
   * Search engines and link previews. They are listed so that they are NOT treated
   * as AI agents: they must always receive the same HTML as a browser, otherwise
   * search rankings and link previews break.
   */
  | "traditional-crawler";

/** How the pattern field should be matched against an incoming User-Agent string. */
export type MatchType =
  /**
   * The product token appears anywhere in the User-Agent string (case-insensitive).
   * Most agents identify themselves inside a browser-like string, for example
   * `Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; ...)`.
   */
  | "token"
  /** The entire User-Agent string must equal the pattern exactly (case-sensitive). */
  | "exact"
  /** The User-Agent string must start with the pattern (case-sensitive). */
  | "prefix"
  /** The pattern is a regular expression applied to the User-Agent string. */
  | "regex";

/** A single entry in the agent UA database. */
export interface AgentEntry {
  /** The user-agent string pattern to match against. */
  readonly pattern: string;
  /** How to match the pattern. */
  readonly matchType: MatchType;
  /** Human-readable name of the agent (e.g., "GPTBot", "Claude Code"). */
  readonly agentName: string;
  /** The company or organization operating this agent (e.g., "OpenAI", "Anthropic"). */
  readonly operator: string;
  /** URL of the operator's website, or null if unknown. */
  readonly operatorUrl: string | null;
  /** The category of this agent, determining default access and monetization policies. */
  readonly category: AgentCategory;
  /** Human-readable description including important notes. */
  readonly description: string;
  /**
   * Whether this agent is known to sign requests with HTTP Message Signatures
   * (RFC 9421 / Web Bot Auth), at least some of the time.
   */
  readonly verificationSupport: boolean;
  /** ISO 8601 date (YYYY-MM-DD) when this agent was first observed or listed, or null if unknown. */
  readonly firstSeen: string | null;
  /** URLs to documentation or references supporting this database entry. */
  readonly sources: readonly string[];
}

/** The root structure of the agents.json database file. */
export interface AgentDatabase {
  readonly $schema?: string;
  readonly version: string;
  readonly lastUpdated: string;
  readonly agents: readonly AgentEntry[];
}

/** The result of matching a User-Agent string against the database. */
export interface UaMatch {
  /** The matched database entry. */
  readonly entry: AgentEntry;
  /**
   * Confidence level of this match.
   * - "high": a distinctive product token, prefix or exact string
   * - "medium": a regular expression
   */
  readonly confidence: "high" | "medium";
}
