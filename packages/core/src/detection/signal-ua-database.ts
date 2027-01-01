import { matchUserAgent } from "@agent-friendly/ua-database";

import type { DetectionSignal } from "../types/trust-tier.js";
import type { UaMatch } from "@agent-friendly/ua-database";

/**
 * SIGNAL 2: User-Agent Database Lookup
 *
 * Matches the User-Agent string against @agent-friendly/ua-database and against the
 * custom agents from the SDK configuration. A User-Agent is only a claim: anyone can send
 * any value. Use signature verification where the identity has to be proven.
 */

/** Result of checking the User-Agent against the database. */
export interface UaDatabaseResult {
  /** Whether a match was found. */
  readonly matched: boolean;
  /** The match, including the entry and confidence level. */
  readonly match: UaMatch | null;
  /** The signals that fired as a result of this analysis. */
  readonly signals: readonly DetectionSignal[];
}

const NO_MATCH: UaDatabaseResult = { matched: false, match: null, signals: [] };

/** Check the User-Agent string against custom agents first, then the agent database. */
export function checkUaDatabase(
  userAgent: string | undefined,
  customAgents: readonly string[] = [],
): UaDatabaseResult {
  if (!userAgent) return NO_MATCH;

  const customAgent = customAgents.find((prefix) => userAgent.startsWith(prefix));
  const match = customAgent ? customAgentMatch(customAgent) : matchUserAgent(userAgent);
  return match ? { matched: true, match, signals: ["ua-database"] } : NO_MATCH;
}

function customAgentMatch(prefix: string): UaMatch {
  return {
    entry: {
      pattern: prefix,
      matchType: "prefix",
      agentName: prefix,
      operator: "Custom",
      operatorUrl: null,
      category: "interactive-agent",
      description: "Custom agent from detection.customAgents",
      verificationSupport: false,
      firstSeen: null,
      sources: [],
    },
    confidence: "high",
  };
}
