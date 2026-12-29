import type { DetectionSignal } from "../types/trust-tier.js";

/**
 * SIGNAL 3: HTTP Header Heuristics
 *
 * Looks for the gaps that programmatic clients leave in their headers. No single gap is
 * conclusive, so each has a weight and the total must reach a threshold.
 *
 * The weights are chosen so that no combination a real browser produces reaches the
 * threshold. In particular, a missing Cookie or Referer is not evidence: every person has
 * neither on a first visit. Browsers also omit Sec-Fetch-* over plain HTTP, and send
 * `Accept: *\/\*` for scripts, so those two together stay below the threshold.
 *
 * An agent that drives a real browser cannot be recognised from headers alone.
 */

interface HeuristicScore {
  readonly name: string;
  readonly fired: boolean;
  readonly weight: number;
  readonly reason: string;
}

/** Result of the header heuristics analysis. */
export interface HeaderHeuristicsResult {
  /** Whether the total reaches the threshold for the "suspected-agent" tier. */
  readonly isSuspected: boolean;
  /** The sum of weights for fired heuristics. */
  readonly totalScore: number;
  /** All heuristics that were evaluated. */
  readonly scores: readonly HeuristicScore[];
  /** The signals that fired as a result of this analysis. */
  readonly signals: readonly DetectionSignal[];
}

/** Minimum total score to classify a request as a suspected agent. */
const SUSPECTED_THRESHOLD = 3;

/** Headers that some agent frameworks add to identify themselves. */
const AGENT_HEADERS = [
  "x-agent-id",
  "x-agent-name",
  "x-agent-version",
  "x-model-context",
  "x-mcp-session",
];

/** Every current browser engine starts its user agent like this. */
const BROWSER_USER_AGENT = /^Mozilla\/5\.0 .*(AppleWebKit|Gecko)\//;

/** Run header heuristics on request headers (lowercase keys). */
export function runHeaderHeuristics(
  headers: Readonly<Record<string, string>>,
): HeaderHeuristicsResult {
  const acceptHeader = headers["accept"] ?? "";
  const agentHeader = AGENT_HEADERS.find((name) => name in headers);

  const scores: HeuristicScore[] = [
    {
      name: "agent-custom-header",
      fired: agentHeader !== undefined,
      weight: 3,
      reason: `Agent header present: ${agentHeader ?? "none"}`,
    },
    {
      name: "missing-accept-language",
      fired: !("accept-language" in headers),
      weight: 2,
      reason: "Browsers always send Accept-Language",
    },
    {
      name: "non-browser-user-agent",
      fired: !BROWSER_USER_AGENT.test(headers["user-agent"] ?? ""),
      weight: 2,
      reason: "User-Agent is missing or does not have browser structure",
    },
    {
      name: "generic-accept-header",
      fired: acceptHeader === "" || acceptHeader === "*/*",
      weight: 1,
      reason: "Accept header names no media type",
    },
    {
      name: "no-sec-fetch-headers",
      fired: !("sec-fetch-site" in headers) && !("sec-fetch-mode" in headers),
      weight: 1,
      reason: "Browsers send Sec-Fetch-* headers over HTTPS",
    },
  ];

  const totalScore = scores
    .filter((score) => score.fired)
    .reduce((total, score) => total + score.weight, 0);
  const isSuspected = totalScore >= SUSPECTED_THRESHOLD;

  return {
    isSuspected,
    totalScore,
    scores,
    signals: isSuspected ? ["header-heuristics"] : [],
  };
}
