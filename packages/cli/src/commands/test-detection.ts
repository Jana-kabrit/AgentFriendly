/**
 * `agentfriendly test-detection` — runs the detection pipeline for a request without a
 * server, and shows how the SDK would classify it.
 */
import { runDetectionPipeline } from "@agent-friendly/core";

import { badge, divider, header, info, label, success, warn } from "../utils/output.js";

import { BROWSER_HEADERS } from "./agent-request.js";

import type { AgentContext } from "@agent-friendly/core";

export interface TestDetectionOptions {
  /** User-Agent to simulate. Default: Chrome */
  readonly userAgent?: string | undefined;
  readonly accept?: string | undefined;
}

const ADVICE: Readonly<Record<AgentContext["tier"], () => void>> = {
  human: () => info("Served like a browser. No agent handling applies."),
  "suspected-agent": () =>
    warn(
      "Subject to agent rules. Receives markdown if it asks, or with proactiveMarkdown: 'suspected'.",
    ),
  "known-agent": () => success("Receives markdown and is subject to agent rules."),
  "verified-agent": () =>
    success("Identity proven. Receives markdown and is subject to agent rules."),
};

export async function runTestDetection(options: TestDetectionOptions): Promise<AgentContext> {
  const headers = simulateHeaders(options);
  header("Detection Pipeline Simulator");
  divider();
  for (const [name, value] of Object.entries(headers)) label(name, value);
  divider();

  const context = await runDetectionPipeline({
    method: "GET",
    url: "https://example.com/",
    path: "/",
    headers,
    body: null,
    query: {},
    ip: null,
  });

  console.log(`  Resolved: ${badge(context.tier)}`);
  label("reason", context.tierResolution.reason);
  label("signals", context.signals.join(", ") || "none");
  if (context.matchedAgent) {
    const { agentName, operator, category, description } = context.matchedAgent;
    label("agent", `${agentName} (${operator})`);
    label("category", category);
    label("description", description);
  }
  divider();
  ADVICE[context.tier]();
  divider();
  return context;
}

/** A browser sends more than a User-Agent, so simulating one takes its other headers too. */
function simulateHeaders({ userAgent, accept }: TestDetectionOptions): Record<string, string> {
  const isBrowser =
    userAgent === undefined || /^Mozilla\/5\.0 .*(Chrome|Firefox|Safari)\//.test(userAgent);
  return {
    ...(isBrowser ? BROWSER_HEADERS : { accept: "*/*" }),
    ...(userAgent === undefined ? {} : { "user-agent": userAgent }),
    ...(accept === undefined ? {} : { accept }),
  };
}
