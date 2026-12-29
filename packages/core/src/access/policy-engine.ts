import { matchesAnyPattern } from "./path-patterns.js";

import type { AgentContext } from "../types/agent-context.js";
import type { AccessConfig, AgentTypePolicy } from "../types/config.js";
import type { TrustTier } from "../types/trust-tier.js";

/**
 * Layer 4 — Access Control Policy Engine
 *
 * Decides whether an agent request is allowed, in this order:
 *
 * 1. policy for the operator (by verified domain or database name)
 * 2. policy for the agent category
 * 3. policy for suspected agents
 * 4. route rules: denied if the path matches `deny` and does not match `allow`
 *
 * The first policy that denies wins. Human requests are never blocked here.
 */

export type PolicyDecision = "allow" | "deny";

export interface PolicyEvaluationResult {
  readonly decision: PolicyDecision;
  readonly reason: string;
  /** HTTP status code for a denial, or null when allowed. */
  readonly statusCode: 403 | null;
}

function allow(reason: string): PolicyEvaluationResult {
  return { decision: "allow", reason, statusCode: null };
}

function deny(reason: string): PolicyEvaluationResult {
  return { decision: "deny", reason, statusCode: 403 };
}

/** Evaluate the access policy for an incoming request. */
export function evaluatePolicy(
  context: AgentContext,
  config: AccessConfig,
): PolicyEvaluationResult {
  if (!context.isAgent) return allow("Not an agent request");

  const allowPatterns = config.allow ?? [];
  const isExplicitlyAllowed = matchesAnyPattern(context.path, allowPatterns);

  for (const { subject, policy } of applicablePolicies(context, config)) {
    if (policy === "deny-all") return deny(`${subject} is not allowed on this site`);
    if (policy === "allow-public" && allowPatterns.length > 0 && !isExplicitlyAllowed) {
      return deny(`${subject} may only access public routes`);
    }
  }

  if (matchesAnyPattern(context.path, config.deny ?? []) && !isExplicitlyAllowed) {
    return deny(`Path "${context.path}" is not available to agents`);
  }
  return allow("No matching deny rule");
}

/** The configured policies that apply to this agent, most specific first. */
function applicablePolicies(
  context: AgentContext,
  config: AccessConfig,
): Array<{ subject: string; policy: AgentTypePolicy }> {
  const operators = config.operators ?? {};
  const agentTypes = config.agentTypes ?? {};
  const category = context.agentCategory;

  const candidates: Array<[subject: string | undefined, policy: AgentTypePolicy | undefined]> = [
    [
      context.verifiedIdentity?.operatorDomain,
      operators[context.verifiedIdentity?.operatorDomain ?? ""],
    ],
    [context.matchedAgent?.operator, operators[context.matchedAgent?.operator ?? ""]],
    [
      category ?? undefined,
      category && category !== "traditional-crawler" ? agentTypes[category] : undefined,
    ],
    [context.tier, context.tier === "suspected-agent" ? agentTypes["suspected-agent"] : undefined],
  ];

  return candidates.flatMap(([subject, policy]) =>
    subject && policy ? [{ subject, policy }] : [],
  );
}

const TIER_ORDER: Readonly<Record<TrustTier, number>> = {
  human: 0,
  "suspected-agent": 1,
  "known-agent": 2,
  "verified-agent": 3,
};

/** Whether a tier is at least as high as the required tier. */
export function meetsMinimumTier(actualTier: TrustTier, requiredTier: TrustTier): boolean {
  return TIER_ORDER[actualTier] >= TIER_ORDER[requiredTier];
}
