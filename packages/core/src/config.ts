import { DEFAULT_TRUSTED_SIGNATURE_AGENTS } from "./detection/verifier-web-bot-auth.js";
import { parsePrice } from "./monetization/pricing.js";

import type { AgentFriendlyConfig, ResolvedConfig } from "./types/config.js";

/** HS256 keys shorter than the hash output weaken the signature (RFC 7518, section 3.2). */
const MIN_TOKEN_SECRET_BYTES = 32;

/**
 * Apply defaults to the configuration and check it.
 *
 * @throws If a layer is enabled without what it needs to do its job. Failing at startup is
 * better than a paywall or a token check that silently does nothing.
 */
export function resolveConfig(config: AgentFriendlyConfig = {}): ResolvedConfig {
  const resolved: ResolvedConfig = {
    debug: config.debug ?? false,
    minAgentTier: config.minAgentTier ?? "suspected-agent",
    detection: {
      proactiveMarkdown: "known",
      customAgents: [],
      headerHeuristics: true,
      agentJsonAcceptHeader: true,
      trustedSignatureAgents: [...DEFAULT_TRUSTED_SIGNATURE_AGENTS],
      ...withoutUndefined(config.detection),
    },
    discovery: {
      llmsTxt: {},
      agentJson: true,
      webagentsMd: true,
      agentTools: true,
      ...withoutUndefined(config.discovery),
    },
    content: {
      markdown: true,
      excludeFromMarkdown: [],
      tokenHeader: true,
      stripSelectors: [],
      ...withoutUndefined(config.content),
      signals: {
        "ai-train": false,
        "ai-input": true,
        search: true,
        ...withoutUndefined(config.content?.signals),
      },
    },
    analytics: {
      webhookHeaders: {},
      trackLlmReferrals: true,
      batchSize: 50,
      flushIntervalMs: 5000,
      ...withoutUndefined(config.analytics),
    },
    access: {
      deny: [],
      allow: [],
      agentTypes: {},
      operators: {},
      ...withoutUndefined(config.access),
    },
    privacy: {
      enabled: false,
      additionalPatterns: [],
      applyToRoutes: ["**"],
      excludeRoutes: [],
      ...withoutUndefined(config.privacy),
    },
    tools: {
      enabled: true,
      basePath: "/agent",
      taskTimeoutMs: 300_000,
      resultRetentionSeconds: 86_400,
      ...withoutUndefined(config.tools),
    },
    monetization: {
      enabled: false,
      network: "base-mainnet",
      routes: {},
      exempt: [],
      ...withoutUndefined(config.monetization),
    },
    multiTenancy: {
      enabled: false,
      sessionTtlSeconds: 3600,
      ...withoutUndefined(config.multiTenancy),
    },
  };
  assertUsable(resolved);
  return resolved;
}

/** Options set to undefined count as not set, so they do not override a default. */
function withoutUndefined<Section extends object>(section: Section | undefined): Section {
  return Object.fromEntries(
    Object.entries(section ?? {}).filter(([, value]) => value !== undefined),
  ) as Section;
}

function assertUsable({
  access,
  detection,
  discovery,
  monetization,
  multiTenancy,
}: ResolvedConfig): void {
  const require = (condition: boolean, message: string): void => {
    if (!condition) throw new Error(`[@agent-friendly/core] Invalid configuration: ${message}`);
  };

  for (const signatureAgent of detection.trustedSignatureAgents) {
    const url = signatureAgent.includes("://") ? signatureAgent : `https://${signatureAgent}`;
    require(URL.canParse(url) &&
      url.startsWith(
        "https://",
      ), `detection.trustedSignatureAgents has "${signatureAgent}", which is not a host or https URL`);
  }

  if (discovery.siteUrl !== undefined) {
    require(/^https?:\/\//.test(discovery.siteUrl) &&
      URL.canParse(
        discovery.siteUrl,
      ), `discovery.siteUrl is "${discovery.siteUrl}", which is not a URL like "https://example.com"`);
  }

  if (access.rateLimit) {
    const { maxRequests, windowSeconds = 60 } = access.rateLimit;
    require(maxRequests > 0, "access.rateLimit.maxRequests has to be positive");
    require(windowSeconds > 0, "access.rateLimit.windowSeconds has to be positive");
  }

  if (multiTenancy.enabled) {
    const secretLength = new TextEncoder().encode(multiTenancy.tokenSecret ?? "").length;
    require(secretLength >=
      MIN_TOKEN_SECRET_BYTES, `multiTenancy.tokenSecret has to be at least ${MIN_TOKEN_SECRET_BYTES} bytes long`);
  }

  if (monetization.enabled) {
    for (const route of Object.values(monetization.routes)) parsePrice(route.price);
    if (!monetization.tollbit) {
      require(Boolean(monetization.walletAddress), "monetization.walletAddress is required");
      require(Boolean(
        monetization.facilitator?.url,
      ), "monetization.facilitator is required: without it, payments cannot be verified");
    }
  }
}

/**
 * Check that a configuration survives being written as JSON. Integrations that copy it
 * into a server bundle use this, because functions and regular expressions would
 * disappear without a trace.
 *
 * @param alternative - What to do instead, for the error message
 * @throws If the configuration contains a function or an object that is not plain data
 */
export function assertPlainData(value: unknown, alternative: string, path = "config"): void {
  if (typeof value === "function" || value instanceof RegExp) {
    throw new Error(`[@agent-friendly] ${path} cannot be set here. ${alternative}`);
  }
  if (typeof value !== "object" || value === null) return;
  for (const [key, item] of Object.entries(value)) {
    assertPlainData(item, alternative, `${path}.${key}`);
  }
}
