import { AsyncLocalStorage } from "node:async_hooks";

import { evaluatePolicy, meetsMinimumTier } from "./access/policy-engine.js";
import { InMemoryRateLimiter, getRateLimitKey } from "./access/rate-limiter.js";
import { resolveConfig } from "./config.js";
import {
  shouldServeMarkdown,
  isExcludedFromMarkdown,
  buildAgentResponseHeaders,
} from "./content/negotiator.js";
import { runDetectionPipeline } from "./detection/pipeline.js";
import {
  generateLlmsTxt,
  generateAgentJson,
  generateWebagentsMd,
  generateAgentToolsJson,
  isDiscoveryPath,
  serveDiscoveryFile,
} from "./discovery/index.js";
import { checkMonetization } from "./monetization/x402.js";
import { validateDelegationToken } from "./multitenancy/token-issuer.js";
import { ToolRegistry } from "./tools/registry.js";
import { InMemoryTaskQueue } from "./tools/task-queue.js";

import type { DiscoveryFiles } from "./discovery/router.js";
import type { AgentContext } from "./types/agent-context.js";
import type { AgentRequest } from "./types/agent-request.js";
import type { HandledResponse } from "./types/agent-response.js";
import type { AgentFriendlyConfig, ResolvedConfig } from "./types/config.js";
import type { ToolDefinition } from "./types/tool-definition.js";

/**
 * Core Middleware Orchestrator
 *
 * This is the heart of the SDK. It composes all 8 layers into a single
 * async function that processes each incoming request.
 *
 * Execution order:
 * 0. Detection pipeline → AgentContext
 * (if agent request:)
 *   1. Multi-tenancy: validate delegation token → inject TenantContext
 *   2. Discovery: serve static discovery files (llms.txt, agent.json, etc.)
 *   3. Access control: evaluate policy + rate limit
 *   4. Monetization: x402 payment check
 *   5. Content negotiation: decide whether to serve markdown
 * (always:)
 *   6. Inject agent response headers (Content-Signal, debug headers)
 *   7. Return the decision
 *
 * The HTML→markdown conversion itself happens in the framework adapter,
 * after the route handler has produced the HTML response. The orchestrator
 * signals this via the content instructions.
 */

/** AsyncLocalStorage for threading AgentContext through the request lifecycle. */
export const agentContextStorage = new AsyncLocalStorage<AgentContext>();

/**
 * Get the AgentContext for the current async execution context.
 * Returns null if called outside of a request handler.
 *
 * @example
 * ```typescript
 * import { getAgentContext } from "@agent-friendly/core"
 *
 * export async function GET(request: Request) {
 *   const ctx = getAgentContext()
 *   if (ctx?.isAgent) {
 *     // Customize response for agent
 *   }
 * }
 * ```
 */
export function getAgentContext(): AgentContext | null {
  return agentContextStorage.getStore() ?? null;
}

/** Indicates whether the content layer should convert the route response to markdown. */
export interface ContentInstructions {
  readonly convertToMarkdown: boolean;
  readonly requestUrl: string;
  readonly additionalStripSelectors: string[];
  readonly agentHeaders: Record<string, string>;
}

/** Full result returned by the orchestrator for a single request. */
export interface OrchestratorResult {
  /** The resolved agent context (always populated, even for human requests). */
  readonly context: AgentContext;
  /**
   * If non-null, the orchestrator is serving this response directly.
   * The framework adapter must return this response immediately, without
   * calling the route handler.
   */
  readonly earlyResponse: HandledResponse | null;
  /**
   * Instructions for the content layer, to be applied after the route handler runs.
   * Only meaningful when earlyResponse is null.
   */
  readonly contentInstructions: ContentInstructions;
}

export class AgentFriendlyMiddleware {
  readonly config: ResolvedConfig;
  readonly toolRegistry: ToolRegistry;
  readonly taskQueue: InMemoryTaskQueue;
  private readonly rateLimiter: InMemoryRateLimiter | null;
  private readonly discoveryFiles: DiscoveryFiles;

  constructor(userConfig: AgentFriendlyConfig = {}) {
    this.config = resolveConfig(userConfig);
    this.toolRegistry = new ToolRegistry();
    this.taskQueue = new InMemoryTaskQueue(this.config.tools.resultRetentionSeconds);

    // Initialize rate limiter if configured
    this.rateLimiter = this.config.access.rateLimit
      ? new InMemoryRateLimiter(
          this.config.access.rateLimit.maxRequests,
          this.config.access.rateLimit.windowSeconds ?? 60,
        )
      : null;

    // Pre-generate discovery files (these are regenerated when tools are registered)
    this.discoveryFiles = this.buildDiscoveryFiles([]);
  }

  /** Register a tool with its handler. Regenerates discovery files. */
  registerTool(definition: ToolDefinition, handler: Parameters<ToolRegistry["register"]>[1]): void {
    this.toolRegistry.register(definition, handler);
    // Discovery files are rebuilt on the next request (lazy evaluation)
  }

  /** Build all discovery files from current state. */
  private buildDiscoveryFiles(tools: readonly ToolDefinition[]): DiscoveryFiles {
    const siteDomain = "localhost"; // Framework adapters override this with the actual domain
    const llmsCfg = this.config.discovery.llmsTxt;
    const llmsTxtConfig = llmsCfg === false ? {} : (llmsCfg ?? {});

    return {
      llmsTxt: generateLlmsTxt({
        siteDomain,
        llmsTxtConfig,
        toolEntries: tools.map((t) => ({
          url: `/api/${t.tool}`,
          description: t.description,
          section: "API & Tools",
        })),
      }),
      agentJson: generateAgentJson({
        siteDomain,
        siteName: llmsTxtConfig.title ?? "Agent-Friendly Site",
        siteDescription: llmsTxtConfig.description ?? "An agent-friendly web application",
        tools,
        contentSignals: this.config.content.signals,
        hasConverseEndpoint: this.config.discovery.converseEndpoint !== undefined,
        hasTaskHandlers: this.toolRegistry.getAllTasks().length > 0,
        toolsBasePath: this.config.tools.basePath,
      }),
      webagentsMd: generateWebagentsMd(tools),
      agentToolsJson: generateAgentToolsJson(tools, siteDomain),
      agentToolVersions: new Map(),
    };
  }

  /**
   * Process an incoming request through all 8 layers.
   * Returns an OrchestratorResult the framework adapter uses to decide
   * how to respond.
   */
  async process(request: AgentRequest): Promise<OrchestratorResult> {
    // -----------------------------------------------------------------------
    // Layers 0 and 8: who is asking, and on whose behalf
    // -----------------------------------------------------------------------
    const context = await this.identify(request);

    // -----------------------------------------------------------------------
    // Layer 1: Discovery File Serving (no tier restriction)
    // -----------------------------------------------------------------------
    if (isDiscoveryPath(request.path) && this.config.discovery.agentJson) {
      const tools = this.toolRegistry.getAllTools();
      const files = this.buildDiscoveryFiles(tools);
      const discoveryResponse = serveDiscoveryFile(request.path, files, context, this.config.debug);
      if (discoveryResponse) {
        return {
          context,
          earlyResponse: discoveryResponse,
          contentInstructions: noContentConversion(request.url),
        };
      }
    }

    // For non-agent requests, return immediately with passthrough + minimal headers
    if (!context.isAgent) {
      return {
        context,
        earlyResponse: null,
        contentInstructions: noContentConversion(request.url),
      };
    }

    // -----------------------------------------------------------------------
    // Layer 4: Access Control
    // -----------------------------------------------------------------------
    const policyResult = evaluatePolicy(context, this.config.access);

    if (policyResult.decision === "deny") {
      return {
        context,
        earlyResponse: {
          handled: true,
          status: 403,
          headers: { "Content-Type": "text/markdown", "Cache-Control": "no-store" },
          body: `# Access Denied\n\n${policyResult.reason}\n`,
          contentType: "text/markdown",
        },
        contentInstructions: noContentConversion(request.url),
      };
    }

    // Rate limiting
    const rateLimitConfig = this.config.access.rateLimit;
    if (this.rateLimiter && rateLimitConfig) {
      const key = getRateLimitKey(context, rateLimitConfig.keyBy);
      const allowed = this.rateLimiter.check(key);
      if (!allowed) {
        const retryAfterSeconds = this.rateLimiter.secondsUntilAllowed(key);
        return {
          context,
          earlyResponse: {
            handled: true,
            status: 429,
            headers: {
              "Content-Type": "text/markdown",
              "Cache-Control": "no-store",
              "Retry-After": String(retryAfterSeconds),
            },
            body: `# Rate Limit Exceeded\n\nThe limit is ${rateLimitConfig.maxRequests} requests per ${rateLimitConfig.windowSeconds ?? 60} seconds. Retry in ${retryAfterSeconds} seconds.\n`,
            contentType: "text/markdown",
          },
          contentInstructions: noContentConversion(request.url),
        };
      }
    }

    // -----------------------------------------------------------------------
    // Layer 7: Monetization (x402)
    // -----------------------------------------------------------------------
    if (this.config.monetization.enabled) {
      const monetizationResponse = await checkMonetization(
        context,
        this.config.monetization as Parameters<typeof checkMonetization>[1],
      );
      if (monetizationResponse) {
        return {
          context,
          earlyResponse: monetizationResponse,
          contentInstructions: noContentConversion(request.url),
        };
      }
    }

    // -----------------------------------------------------------------------
    // Layer 2: Content Negotiation Instructions
    // -----------------------------------------------------------------------
    const agentHeaders = buildAgentResponseHeaders(context, this.config.content, this.config.debug);

    const willConvertMarkdown =
      shouldServeMarkdown(context, this.config.content, this.config.detection.proactiveMarkdown) &&
      !isExcludedFromMarkdown(context.path, this.config.content.excludeFromMarkdown);

    return {
      context,
      earlyResponse: null,
      contentInstructions: {
        convertToMarkdown: willConvertMarkdown,
        requestUrl: request.url,
        additionalStripSelectors: this.config.content.stripSelectors,
        agentHeaders,
      },
    };
  }

  /** Layers 0 and 8: work out who is asking, and on whose behalf, without applying any rule. */
  async identify(request: AgentRequest): Promise<AgentContext> {
    const context = await runDetectionPipeline(
      request,
      this.config.detection,
      this.config.discovery.siteUrl,
    );
    if (!this.config.multiTenancy.enabled) return context;

    const authorization = request.headers["authorization"] ?? "";
    const token =
      request.headers["x-agent-session"] ??
      (/^(bearer|agentsession)\s/i.test(authorization) ? authorization : undefined);
    if (!token) return context;

    const { tenantContext, errorReason } = await validateDelegationToken(
      token,
      this.config.multiTenancy,
    );
    if (!tenantContext) return withTrace(context, `Delegation token rejected: ${errorReason}`);

    // The user has authorized this agent, which says more than any User-Agent string.
    const isPromoted = !meetsMinimumTier(context.tier, "known-agent");
    const signals = [...context.signals, "delegation-token" as const];
    const tier = isPromoted ? "known-agent" : context.tier;
    const reason = isPromoted ? "Valid delegation token" : context.tierResolution.reason;
    return withTrace(
      {
        ...context,
        tier,
        isAgent: true,
        signals,
        tierResolution: { tier, signals, reason },
        tenantContext,
      },
      `Acting for user ${tenantContext.userId} of tenant ${tenantContext.tenantId}`,
    );
  }
}

function withTrace(context: AgentContext, action: string): AgentContext {
  const entry = { layer: "Layer8:MultiTenancy", action, durationMs: 0 };
  return Object.freeze({ ...context, trace: [...context.trace, entry] });
}

/** Returns a no-op ContentInstructions for requests that don't need content conversion. */
function noContentConversion(url: string): ContentInstructions {
  return {
    convertToMarkdown: false,
    requestUrl: url,
    additionalStripSelectors: [],
    agentHeaders: {},
  };
}
