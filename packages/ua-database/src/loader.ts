import { AGENT_DATABASE } from "./data.js";

import type { AgentCategory, AgentEntry, MatchType, UaMatch } from "./types.js";

/**
 * Entries grouped by match type, longest pattern first, so that a specific
 * pattern ("Applebot-Extended") always wins over a shorter one ("Applebot").
 */
function entriesOfType(matchType: MatchType): readonly AgentEntry[] {
  return AGENT_DATABASE.agents
    .filter((agent) => agent.matchType === matchType)
    .sort((first, second) => second.pattern.length - first.pattern.length);
}

const EXACT_ENTRIES = new Map(entriesOfType("exact").map((entry) => [entry.pattern, entry]));
const TOKEN_ENTRIES = entriesOfType("token").map((entry) => ({
  entry,
  token: entry.pattern.toLowerCase(),
}));
const PREFIX_ENTRIES = entriesOfType("prefix");
const REGEX_ENTRIES = entriesOfType("regex").map((entry) => ({
  entry,
  regex: new RegExp(entry.pattern),
}));

/** Characters that would make a hit part of a longer word, such as the "-" in "Fake-Googlebot". */
const JOINS_BEFORE = /[a-z0-9_-]/;
const JOINS_AFTER = /[a-z0-9]/;

/**
 * Whether a product token appears in a User-Agent string as a word of its own.
 * Both arguments must already be lowercase.
 */
function containsToken(userAgent: string, token: string): boolean {
  let position = userAgent.indexOf(token);
  while (position !== -1) {
    const characterBefore = userAgent.charAt(position - 1);
    const characterAfter = userAgent.charAt(position + token.length);
    if (!JOINS_BEFORE.test(characterBefore) && !JOINS_AFTER.test(characterAfter)) return true;
    position = userAgent.indexOf(token, position + 1);
  }
  return false;
}

/**
 * Match a User-Agent string against the database.
 *
 * Matching order: exact, token, prefix, regex. Within a type the longest pattern wins.
 * Returns null if nothing matches.
 */
export function matchUserAgent(userAgent: string): UaMatch | null {
  if (userAgent.trim().length === 0) return null;

  const exactEntry = EXACT_ENTRIES.get(userAgent);
  if (exactEntry) return { entry: exactEntry, confidence: "high" };

  const lowercaseUserAgent = userAgent.toLowerCase();
  const tokenHit = TOKEN_ENTRIES.find(({ token }) => containsToken(lowercaseUserAgent, token));
  if (tokenHit) return { entry: tokenHit.entry, confidence: "high" };

  const prefixEntry = PREFIX_ENTRIES.find((entry) => userAgent.startsWith(entry.pattern));
  if (prefixEntry) return { entry: prefixEntry, confidence: "high" };

  const regexHit = REGEX_ENTRIES.find(({ regex }) => regex.test(userAgent));
  if (regexHit) return { entry: regexHit.entry, confidence: "medium" };

  return null;
}

/** All entries in the database. */
export function getAllAgents(): readonly AgentEntry[] {
  return AGENT_DATABASE.agents;
}

/** The database version string. */
export function getDatabaseVersion(): string {
  return AGENT_DATABASE.version;
}

/** All agents of a specific category. */
export function getAgentsByCategory(category: AgentCategory): readonly AgentEntry[] {
  return AGENT_DATABASE.agents.filter((agent) => agent.category === category);
}
