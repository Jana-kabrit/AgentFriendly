import { matchesAnyPattern } from "../access/path-patterns.js";
import { meetsMinimumTier } from "../access/policy-engine.js";

import { htmlToMarkdown } from "./html-to-markdown.js";

import type { MarkdownConversionResult } from "./html-to-markdown.js";
import type { AgentContext } from "../types/agent-context.js";
import type { ContentConfig, ContentSignalsConfig, DetectionConfig } from "../types/config.js";
import type { TrustTier } from "../types/trust-tier.js";

/**
 * Layer 2 — Content Negotiator
 *
 * Decides whether a request should receive markdown, and builds the response headers that
 * describe the content.
 */

/** Paths that serve data rather than pages. */
const ALWAYS_EXCLUDED_PATTERNS = ["**/*.json", "**/api/**"];

/**
 * Build the `content-signal` header value.
 * Format: "ai-train=no, ai-input=yes, search=yes"
 */
export function buildContentSignalHeader(signals: ContentSignalsConfig = {}): string {
  const answer = (isAllowed: boolean): string => (isAllowed ? "yes" : "no");
  return [
    `ai-train=${answer(signals["ai-train"] ?? false)}`,
    `ai-input=${answer(signals["ai-input"] ?? true)}`,
    `search=${answer(signals["search"] ?? true)}`,
  ].join(", ");
}

/** The lowest tier that receives markdown without asking for it, per `proactiveMarkdown` value. */
const PROACTIVE_MINIMUM_TIER: Readonly<Record<"suspected" | "known" | "verified", TrustTier>> = {
  suspected: "suspected-agent",
  known: "known-agent",
  verified: "verified-agent",
};

/**
 * Whether to serve markdown to this request (ADR-008): always when an agent asks for it,
 * otherwise from the tier set by `detection.proactiveMarkdown`.
 */
export function shouldServeMarkdown(
  context: AgentContext,
  config: ContentConfig,
  proactiveMarkdown: DetectionConfig["proactiveMarkdown"] = "known",
): boolean {
  if (!context.isAgent || config.markdown === false) return false;
  if (context.requestedMarkdown) return true;
  if (proactiveMarkdown === false) return false;
  return meetsMinimumTier(context.tier, PROACTIVE_MINIMUM_TIER[proactiveMarkdown]);
}

/** Whether a path is never converted to markdown, by built-in rule or by configuration. */
export function isExcludedFromMarkdown(
  path: string,
  userExcluded: readonly string[] = [],
): boolean {
  return matchesAnyPattern(path, [...ALWAYS_EXCLUDED_PATTERNS, ...userExcluded]);
}

/** Headers added to every response for an agent, plus debug headers in debug mode. */
export function buildAgentResponseHeaders(
  context: AgentContext,
  config: ContentConfig,
  debugMode: boolean,
): Record<string, string> {
  const headers: Record<string, string> = {
    "content-signal": buildContentSignalHeader(config.signals),
  };
  if (!debugMode) return headers;

  headers["x-agentfriendly-tier"] = context.tier;
  headers["x-agentfriendly-request-id"] = context.requestId;
  headers["x-agentfriendly-signals"] = context.signals.join(",");
  headers["x-agentfriendly-detection-reason"] = context.tierResolution.reason;
  if (context.matchedAgent) {
    headers["x-agentfriendly-agent-name"] = context.matchedAgent.agentName;
    headers["x-agentfriendly-agent-operator"] = context.matchedAgent.operator;
  }
  return headers;
}

/** Convert the HTML that a route handler returned. Used by the framework adapters. */
export async function convertResponseToMarkdown(
  htmlBody: string,
  requestUrl: string,
  additionalStripSelectors: readonly string[],
): Promise<MarkdownConversionResult> {
  return htmlToMarkdown(htmlBody, requestUrl, additionalStripSelectors);
}
