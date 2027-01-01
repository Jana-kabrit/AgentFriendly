import { normalizePath } from "../request.js";

import { analyzeAcceptHeader } from "./signal-accept-header.js";
import { runHeaderHeuristics } from "./signal-header-heuristics.js";
import { checkUaDatabase } from "./signal-ua-database.js";
import { verifyClawdentityToken } from "./verifier-clawdentity.js";
import { verifyWebBotAuth } from "./verifier-web-bot-auth.js";

import type { SignatureVerificationResult } from "./verifier-web-bot-auth.js";
import type { AgentContext } from "../types/agent-context.js";
import type { AgentRequest } from "../types/agent-request.js";
import type { DetectionConfig } from "../types/config.js";
import type { DetectionSignal, TrustTier } from "../types/trust-tier.js";

/**
 * Layer 0 — Detection Pipeline
 *
 * Collects detection signals and resolves the highest trust tier that any of them earns:
 *
 * 1. valid signature or identity token → "verified-agent"
 * 2. User-Agent in the agent database  → "known-agent"
 * 3. asks for markdown, or headers no browser sends → "suspected-agent"
 * 4. none of the above → "human"
 *
 * Traditional crawlers (search engines, link previews) are resolved as "human" on
 * purpose: they must receive exactly what a browser receives.
 *
 * @param siteUrl - Public origin of the site, which signatures have to be made for
 */
export async function runDetectionPipeline(
  request: AgentRequest,
  config: DetectionConfig = {},
  siteUrl?: string,
): Promise<AgentContext> {
  const startedAt = Date.now();
  const { headers } = request;

  const accept = analyzeAcceptHeader(headers["accept"]);
  const userAgent = checkUaDatabase(headers["user-agent"], config.customAgents);
  const heuristics = config.headerHeuristics === false ? null : runHeaderHeuristics(headers);
  const verification = await verifyIdentity(request, config, siteUrl);

  const asksForAgentFormat =
    accept.prefersMarkdown || (accept.prefersAgentJson && config.agentJsonAcceptHeader !== false);
  const matchedAgent = userAgent.match?.entry ?? null;
  const { identity } = verification;

  const signals: DetectionSignal[] = [];
  if (asksForAgentFormat) signals.push("accept-header");
  signals.push(...userAgent.signals, ...(heuristics?.signals ?? []));
  if (identity)
    signals.push(identity.method === "rfc9421" ? "rfc9421-signature" : "clawdentity-ait");

  const { tier, reason } = resolveTier({
    verifiedAs: identity?.agentId ?? null,
    matchedAgentName: matchedAgent?.agentName ?? null,
    isTraditionalCrawler: matchedAgent?.category === "traditional-crawler",
    asksForAgentFormat,
    looksAutomated: heuristics?.isSuspected ?? false,
  });

  return Object.freeze<AgentContext>({
    requestId: crypto.randomUUID(),
    receivedAt: new Date(startedAt).toISOString(),
    tier,
    tierResolution: { tier, signals, reason },
    isAgent: tier !== "human",
    userAgent: headers["user-agent"] ?? "",
    matchedAgent,
    agentCategory: matchedAgent?.category ?? null,
    signals,
    verifiedIdentity: identity,
    tenantContext: null,
    requestedMarkdown: accept.prefersMarkdown,
    path: normalizePath(request.path),
    method: request.method,
    headers,
    ip: request.ip,
    trace: [
      {
        layer: "Layer0:Detection",
        action: verification.errorReason
          ? `${reason}. Identity not verified: ${verification.errorReason}`
          : reason,
        durationMs: Date.now() - startedAt,
      },
    ],
  });
}

const NOTHING_TO_VERIFY: SignatureVerificationResult = { identity: null, errorReason: null };
const SITE_URL_IS_MISSING: SignatureVerificationResult = {
  identity: null,
  errorReason: "discovery.siteUrl is not set, so the signature could be for another site",
};

/** Verify the caller's identity if the request carries a signature or an identity token. */
async function verifyIdentity(
  request: AgentRequest,
  config: DetectionConfig,
  siteUrl: string | undefined,
): Promise<SignatureVerificationResult> {
  if ("signature-input" in request.headers) {
    if (!siteUrl) return SITE_URL_IS_MISSING;
    // The client chooses the host in `request.url`. Another site that an agent has visited
    // could repeat the signed request here and name itself as the host.
    const { pathname, search } = new URL(request.url);
    const url = `${new URL(siteUrl).origin}${pathname}${search}`;
    return verifyWebBotAuth({ ...request, url }, config.trustedSignatureAgents);
  }
  const authorization = request.headers["authorization"];
  if (config.clawdentityRegistryUrl && /^agenttoken\s/i.test(authorization ?? "")) {
    return verifyClawdentityToken(authorization, config.clawdentityRegistryUrl);
  }
  return NOTHING_TO_VERIFY;
}

interface TierEvidence {
  readonly verifiedAs: string | null;
  readonly matchedAgentName: string | null;
  readonly isTraditionalCrawler: boolean;
  readonly asksForAgentFormat: boolean;
  readonly looksAutomated: boolean;
}

function resolveTier(evidence: TierEvidence): { tier: TrustTier; reason: string } {
  if (evidence.verifiedAs) {
    return { tier: "verified-agent", reason: `Identity verified as ${evidence.verifiedAs}` };
  }
  if (evidence.isTraditionalCrawler) {
    return {
      tier: "human",
      reason: `${evidence.matchedAgentName} is a search or link-preview crawler and is served like a browser`,
    };
  }
  if (evidence.matchedAgentName) {
    return { tier: "known-agent", reason: `User-Agent matches ${evidence.matchedAgentName}` };
  }
  if (evidence.asksForAgentFormat) {
    return { tier: "suspected-agent", reason: "Accept header asks for an agent format" };
  }
  if (evidence.looksAutomated) {
    return { tier: "suspected-agent", reason: "Headers do not look like a browser" };
  }
  return { tier: "human", reason: "No agent signals" };
}
