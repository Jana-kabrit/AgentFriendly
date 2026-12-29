import type { DetectionSignal } from "../types/trust-tier.js";

/**
 * SIGNAL 1: Accept Header Analysis
 *
 * Browsers never name `text/markdown` or `application/agent+json`, so either one is a
 * reliable sign of an agent. Only an explicit entry counts: a wildcard such as `*\/\*`
 * is what browsers send for scripts and `fetch()` calls, and says nothing.
 */

/** Media types that ask for markdown. `text/x-markdown` predates the registered type. */
const MARKDOWN_TYPES = ["text/markdown", "text/x-markdown"];

/** One media type in an Accept header with its quality factor. 1.0 = highest preference. */
interface AcceptEntry {
  readonly mimeType: string;
  readonly quality: number;
}

/**
 * Parse an Accept header value into a list of entries, highest quality first.
 * Entries with an invalid quality factor are dropped.
 */
export function parseAcceptHeader(acceptHeader: string): AcceptEntry[] {
  return acceptHeader
    .toLowerCase()
    .split(",")
    .map((entry) => {
      const [mimeType = "", ...parameters] = entry.split(";").map((part) => part.trim());
      const qualityParameter = parameters.find((parameter) => parameter.startsWith("q="));
      const quality = qualityParameter ? Number(qualityParameter.slice("q=".length)) : 1.0;
      return { mimeType, quality };
    })
    .filter(({ mimeType, quality }) => mimeType !== "" && !Number.isNaN(quality))
    .sort((first, second) => second.quality - first.quality);
}

/** The quality factor for a media type, falling back to `type/*` and then `*\/\*`. */
export function getQualityFor(entries: readonly AcceptEntry[], mimeType: string): number {
  const typeWildcard = `${mimeType.split("/")[0]}/*`;
  for (const candidate of [mimeType, typeWildcard, "*/*"]) {
    const entry = entries.find((acceptEntry) => acceptEntry.mimeType === candidate);
    if (entry) return entry.quality;
  }
  return 0;
}

/** Result of analyzing the Accept header for agent signals. */
export interface AcceptHeaderResult {
  /** Whether the client names markdown and ranks it at least as high as HTML. */
  readonly prefersMarkdown: boolean;
  /** Whether the client is requesting the agent manifest (`application/agent+json`). */
  readonly prefersAgentJson: boolean;
  /** Whether any agent-specific media type preference was detected. */
  readonly hasAgentSignal: boolean;
  /** The signals that fired as a result of this analysis. */
  readonly signals: readonly DetectionSignal[];
}

/** Analyze the Accept header and return the detected agent signals. */
export function analyzeAcceptHeader(acceptHeader: string | undefined): AcceptHeaderResult {
  const entries = parseAcceptHeader(acceptHeader ?? "");

  const markdownQuality = Math.max(
    0,
    ...entries
      .filter((entry) => MARKDOWN_TYPES.includes(entry.mimeType))
      .map((entry) => entry.quality),
  );
  const prefersMarkdown =
    markdownQuality > 0 && markdownQuality >= getQualityFor(entries, "text/html");
  const prefersAgentJson = entries.some((entry) => entry.mimeType === "application/agent+json");

  const hasAgentSignal = prefersMarkdown || prefersAgentJson;
  return {
    prefersMarkdown,
    prefersAgentJson,
    hasAgentSignal,
    signals: hasAgentSignal ? ["accept-header"] : [],
  };
}
