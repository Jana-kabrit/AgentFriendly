import { readFileSync } from "node:fs";

import type { AgentContext } from "../src/types/agent-context.js";
import type { AgentRequest } from "../src/types/agent-request.js";

/** Read a fixture that is shared with the Python SDK. */
export function readFixture<Fixture>(fileName: string): Fixture {
  const url = new URL(`../../../conformance/${fileName}`, import.meta.url);
  return JSON.parse(readFileSync(url, "utf-8")) as Fixture;
}

export const GPTBOT_USER_AGENT =
  "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.3; +https://openai.com/gptbot)";

export const BROWSER_HEADERS = {
  "user-agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36",
  accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "accept-language": "en-US,en;q=0.9",
  "sec-fetch-site": "none",
  "sec-fetch-mode": "navigate",
};

/** A request from GPTBot. */
export function agentRequest(
  path: string,
  { headers, ip }: { headers?: Record<string, string>; ip?: string } = {},
): AgentRequest {
  return createRequest(path, { "user-agent": GPTBOT_USER_AGENT, ...headers }, ip ?? "198.51.100.1");
}

/** A request from a person using Chrome. */
export function browserRequest(path: string, headers: Record<string, string> = {}): AgentRequest {
  return createRequest(path, { ...BROWSER_HEADERS, ...headers }, "203.0.113.1");
}

function createRequest(path: string, headers: Record<string, string>, ip: string): AgentRequest {
  const url = `https://shop.example${path}`;
  return { method: "GET", url, path, headers, body: null, query: {}, ip };
}

/** A context for testing one layer on its own. Describes a known agent unless overridden. */
export function makeContext(overrides: Partial<AgentContext> = {}): AgentContext {
  const tier = overrides.tier ?? "known-agent";
  return {
    requestId: "request-1",
    receivedAt: "2026-01-01T00:00:00.000Z",
    tier,
    tierResolution: { tier, signals: [], reason: "test" },
    isAgent: tier !== "human",
    userAgent: GPTBOT_USER_AGENT,
    matchedAgent: null,
    agentCategory: null,
    signals: [],
    verifiedIdentity: null,
    tenantContext: null,
    requestedMarkdown: false,
    path: "/",
    method: "GET",
    headers: {},
    ip: "198.51.100.1",
    trace: [],
    ...overrides,
  };
}
