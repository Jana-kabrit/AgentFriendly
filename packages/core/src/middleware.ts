import { AsyncLocalStorage } from "node:async_hooks";

import { evaluatePolicy, meetsMinimumTier } from "./access/policy-engine.js";
import { getRateLimitKey, InMemoryRateLimiter } from "./access/rate-limiter.js";
import { WebhookAnalyticsAdapter } from "./analytics/adapter.js";
import { AnalyticsCollector } from "./analytics/collector.js";
import { resolveConfig } from "./config.js";
import {
  buildAgentResponseHeaders,
  isExcludedFromMarkdown,
  shouldServeMarkdown,
} from "./content/negotiator.js";
import { runDetectionPipeline } from "./detection/pipeline.js";
import { serveDiscoveryFile } from "./discovery/router.js";
import { parsePrice } from "./monetization/pricing.js";
import { X402PaymentGate } from "./monetization/x402.js";
import { validateDelegationToken } from "./multitenancy/token-issuer.js";
import { shouldMaskPii } from "./privacy/masker.js";
import { makePrivate, rewriteResponse, toWebResponse, withHeaders } from "./response.js";
import { ToolEndpoints } from "./tools/endpoints.js";
import { ToolRegistry } from "./tools/registry.js";

import type { VerifiedPayment } from "./monetization/payment-types.js";
import type { TaskHandlerDefinition, ToolHandler } from "./tools/registry.js";
import type { AgentContext } from "./types/agent-context.js";
import type { AgentRequest } from "./types/agent-request.js";
import type { HandledResponse } from "./types/agent-response.js";
import type { AgentFriendlyConfig, ResolvedConfig } from "./types/config.js";
import type { ToolDefinition } from "./types/tool-definition.js";

/** Makes the AgentContext available to everything that runs while handling a request. */
export const agentContextStorage = new AsyncLocalStorage<AgentContext>();

/**
 * Get the AgentContext of the request that is being handled, or null outside of one.
 *
 * @example
 * ```typescript
 * const context = getAgentContext();
 * if (context?.isAgent) {
 *   // Customize the response for agents
 * }
 * ```
 */
export function getAgentContext(): AgentContext | null {
  return agentContextStorage.getStore() ?? null;
}

/** What to do with the response of the route handler. */
export interface ResponseInstructions {
  /** Convert an HTML body to markdown. */
  readonly convertToMarkdown: boolean;
  /** Mask personal data in a text or JSON body. */
  readonly maskPii: boolean;
  /** The page has a markdown version, so HTML responses need `Vary: Accept`. */
  readonly variesByAccept: boolean;
  /** Settle this payment once the handler has succeeded. */
  readonly payment: VerifiedPayment | null;
  /** Headers to add to the response. */
  readonly headers: Readonly<Record<string, string>>;
}

/** The decision of the pipeline about a request. */
export interface ProcessResult {
  /** Who is asking. Always present, also for people. */
  readonly context: AgentContext;
  /** URL of the request, for links and payment terms. */
  readonly url: string;
  /** If set, send this response and do not call the route handler. */
  readonly earlyResponse: HandledResponse | null;
  /** How to finish the response of the route handler. */
  readonly instructions: ResponseInstructions;
}

/** Leaves the response as it is. */
const NO_INSTRUCTIONS: ResponseInstructions = {
  convertToMarkdown: false,
  maskPii: false,
  variesByAccept: false,
  payment: null,
  headers: {},
};

/**
 * Core Middleware Orchestrator
 *
 * Composes the layers into two steps that every framework adapter calls:
 *
 * 1. `process()` runs before the route handler and decides who is asking and whether the
 *    request may proceed
 * 2. `finalize()` runs after the route handler and turns its response into what the agent
 *    should receive
 *
 * Adapters for frameworks with Web-standard requests call `handle()`, which does both.
 */
export class AgentFriendlyMiddleware {
  readonly config: ResolvedConfig;
  readonly toolRegistry = new ToolRegistry();

  private readonly analytics: AnalyticsCollector | null;
  private readonly paymentGate: X402PaymentGate;
  private readonly rateLimiter: InMemoryRateLimiter | null;
  private readonly toolEndpoints: ToolEndpoints;

  constructor(userConfig: AgentFriendlyConfig = {}) {
    this.config = resolveConfig(userConfig);
    const { access, analytics, discovery, monetization, tools } = this.config;

    const analyticsAdapter =
      analytics.adapter ??
      (analytics.webhookUrl
        ? new WebhookAnalyticsAdapter(analytics.webhookUrl, analytics.webhookHeaders)
        : null);
    this.analytics = analyticsAdapter && new AnalyticsCollector(analyticsAdapter, analytics);
    this.paymentGate = new X402PaymentGate(monetization);
    this.rateLimiter = access.rateLimit
      ? new InMemoryRateLimiter(access.rateLimit.maxRequests, access.rateLimit.windowSeconds)
      : null;
    this.toolEndpoints = new ToolEndpoints(this.toolRegistry, tools, discovery.converseEndpoint);
  }

  /** Accept either a configuration or an existing instance, as adapters do. */
  static from(
    configOrInstance: AgentFriendlyConfig | AgentFriendlyMiddleware = {},
  ): AgentFriendlyMiddleware {
    return configOrInstance instanceof AgentFriendlyMiddleware
      ? configOrInstance
      : new AgentFriendlyMiddleware(configOrInstance);
  }

  /**
   * Offer a tool to agents. It becomes callable at POST {basePath}/tools/{name} and is
   * listed in the discovery files.
   */
  registerTool<Input extends Record<string, unknown>>(
    definition: ToolDefinition,
    handler: ToolHandler<Input>,
  ): void {
    if (definition.pricing?.model === "per-request") parsePrice(definition.pricing.amount ?? 0);
    this.toolRegistry.register(definition, handler);
  }

  /** Offer a long-running operation to agents at POST {basePath}/tasks/{name}. */
  registerTask(task: TaskHandlerDefinition): void {
    this.toolRegistry.registerTask(task);
  }

  // -------------------------------------------------------------------------
  // Before the route handler
  // -------------------------------------------------------------------------

  /** Decide what happens to a request. */
  async process(request: AgentRequest): Promise<ProcessResult> {
    const { config } = this;
    const context = await this.identify(request);

    const publicFile =
      this.serveDebugInfo(context) ?? serveDiscoveryFile(request, config, this.toolRegistry);
    if (publicFile) return this.respond(request, context, publicFile);

    const toolCall = this.toolEndpoints.resolve(request);
    if (!context.isAgent && !toolCall) {
      const variesByAccept = this.isConvertible(context);
      return {
        ...this.passThrough(request, context),
        instructions: { ...NO_INSTRUCTIONS, variesByAccept },
      };
    }

    // Tools are only for agents, so their rules and prices apply whatever `minAgentTier` says.
    const isEnforced = toolCall !== null || meetsMinimumTier(context.tier, config.minAgentTier);
    let payment: VerifiedPayment | null = null;
    if (isEnforced) {
      const refusal = this.enforceAccess(context) ?? this.enforceRateLimit(context);
      if (refusal) return this.respond(request, context, refusal);

      const toolPricing = this.toolEndpoints.pricingFor(toolCall);
      const decision = await this.paymentGate.check(context, request.url, toolPricing);
      if (decision.outcome === "refused") {
        const amountUsdc = parsePrice(decision.price.price) / 1_000_000;
        this.analytics?.track(context, decision.response.status, {
          type: "payment-challenged",
          amountUsdc,
        });
        return this.respond(request, context, decision.response);
      }
      if (decision.outcome === "verified") payment = decision.payment;
    }

    if (toolCall) {
      const toolResponse = await agentContextStorage.run(context, () =>
        this.toolEndpoints.handle(toolCall, request, context),
      );
      this.analytics?.track(context, toolResponse.status, { type: "tool-call" });
      return this.respond(request, context, toolResponse, {
        ...NO_INSTRUCTIONS,
        maskPii: shouldMaskPii(context, config.privacy),
        payment,
      });
    }

    const variesByAccept = this.isConvertible(context);
    return {
      ...this.passThrough(request, context),
      instructions: {
        convertToMarkdown:
          variesByAccept &&
          shouldServeMarkdown(context, config.content, config.detection.proactiveMarkdown),
        maskPii: shouldMaskPii(context, config.privacy),
        variesByAccept,
        payment,
        headers: buildAgentResponseHeaders(context, config.content, config.debug),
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

  /** Layer 4: apply access policies. */
  private enforceAccess(context: AgentContext): HandledResponse | null {
    const { decision, reason } = evaluatePolicy(context, this.config.access);
    if (decision === "allow") return null;
    this.analytics?.track(context, 403, { type: "access-denied", reason });
    return refusal(403, "Access Denied", reason);
  }

  /** Layer 4: count the request against the rate limit. */
  private enforceRateLimit(context: AgentContext): HandledResponse | null {
    const { rateLimit } = this.config.access;
    if (!this.rateLimiter || !rateLimit) return null;

    const key = getRateLimitKey(context, rateLimit.keyBy);
    if (this.rateLimiter.check(key)) return null;
    this.analytics?.track(context, 429, { type: "rate-limited" });

    const retryAfterSeconds = this.rateLimiter.secondsUntilAllowed(key);
    return refusal(
      429,
      "Rate Limit Exceeded",
      `The limit is ${rateLimit.maxRequests} requests per ${rateLimit.windowSeconds ?? 60} seconds. Retry in ${retryAfterSeconds} seconds.`,
      { "Retry-After": String(retryAfterSeconds) },
    );
  }

  /** Whether the page has a markdown version for clients that want one. */
  private isConvertible(context: AgentContext): boolean {
    const { markdown, excludeFromMarkdown } = this.config.content;
    return markdown && !isExcludedFromMarkdown(context.path, excludeFromMarkdown);
  }

  /** In debug mode, GET /agent-debug shows how the request was classified. */
  private serveDebugInfo(context: AgentContext): HandledResponse | null {
    if (!this.config.debug || context.path !== "/agent-debug") return null;
    return {
      handled: true,
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Robots-Tag": "noindex",
      },
      // Leave out the request headers, which may contain credentials.
      body: JSON.stringify({ ...context, headers: undefined }, null, 2),
      contentType: "application/json",
    };
  }

  private passThrough(request: AgentRequest, context: AgentContext): ProcessResult {
    return { context, url: request.url, earlyResponse: null, instructions: NO_INSTRUCTIONS };
  }

  /** Answer the request here. A tool result still has to be masked and paid for. */
  private async respond(
    request: AgentRequest,
    context: AgentContext,
    response: HandledResponse,
    instructions: ResponseInstructions = NO_INSTRUCTIONS,
  ): Promise<ProcessResult> {
    const result: ProcessResult = {
      context,
      url: request.url,
      earlyResponse: response,
      instructions,
    };
    if (!instructions.maskPii && !instructions.payment) return result;

    const finished = await this.finish(result, toWebResponse(response));
    return {
      ...result,
      instructions: NO_INSTRUCTIONS,
      earlyResponse: {
        ...response,
        status: finished.response.status,
        headers: Object.fromEntries(finished.response.headers.entries()),
        body: await finished.response.text(),
      },
    };
  }

  // -------------------------------------------------------------------------
  // After the route handler
  // -------------------------------------------------------------------------

  /** Turn the response of the route handler into what the agent should receive. */
  async finalize(result: ProcessResult, response: Response): Promise<Response> {
    const finished = await this.finish(result, response);
    this.recordResponse(result, finished.response.status, finished.markdownTokens);
    return finished.response;
  }

  /**
   * Record a response in analytics. `finalize()` does this already; adapters only call it
   * for responses that did not go through there.
   */
  recordResponse(
    result: ProcessResult,
    statusCode: number,
    markdownTokens: number | null = null,
  ): void {
    this.analytics?.trackResponse(result.context, statusCode, markdownTokens);
  }

  private async finish(
    result: ProcessResult,
    response: Response,
  ): Promise<{ response: Response; markdownTokens: number | null }> {
    const rewritten = await rewriteResponse(response, result, this.config);

    // Settle last, so that an agent does not pay for a request that failed.
    const { payment } = result.instructions;
    if (!payment || !rewritten.response.ok) return rewritten;

    const settlement = await this.paymentGate.settle(payment, result.url);
    if (!settlement.settled) {
      return { response: toWebResponse(settlement.response), markdownTokens: null };
    }
    const headers = new Headers(rewritten.response.headers);
    for (const [name, value] of Object.entries(settlement.receiptHeaders)) headers.set(name, value);
    // A shared cache would hand the paid content to the next agent for free.
    makePrivate(headers);
    this.analytics?.track(result.context, rewritten.response.status, {
      type: "payment-completed",
      amountUsdc: Number(payment.requirements.amount) / 1_000_000,
      network: payment.requirements.network,
    });
    return { ...rewritten, response: withHeaders(rewritten.response, headers) };
  }

  /**
   * Handle a Web-standard request from start to finish.
   *
   * @param next - Calls the route handler. Runs with `getAgentContext()` available.
   */
  async handle(
    request: AgentRequest,
    next: (context: AgentContext) => Promise<Response> | Response,
  ): Promise<Response> {
    const result = await this.process(request);
    if (result.earlyResponse) return toWebResponse(result.earlyResponse, request.method);
    const response = await agentContextStorage.run(result.context, () => next(result.context));
    return this.finalize(result, response);
  }

  // -------------------------------------------------------------------------
  // Lifecycle
  // -------------------------------------------------------------------------

  /** Write buffered analytics events now. Pass the promise to `waitUntil` on the edge. */
  async flush(): Promise<void> {
    await this.analytics?.flush();
  }

  /** Write the remaining analytics events and release resources. Call this on shutdown. */
  async close(): Promise<void> {
    await this.analytics?.close();
  }
}

function withTrace(context: AgentContext, action: string): AgentContext {
  const entry = { layer: "Layer8:MultiTenancy", action, durationMs: 0 };
  return Object.freeze({ ...context, trace: [...context.trace, entry] });
}

/** A refusal in markdown, which must not be cached and served to somebody else. */
function refusal(
  status: 403 | 429,
  title: string,
  explanation: string,
  headers: Readonly<Record<string, string>> = {},
): HandledResponse {
  return {
    handled: true,
    status,
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Cache-Control": "no-store",
      ...headers,
    },
    body: `# ${title}\n\n${explanation}\n`,
    contentType: "text/markdown",
  };
}
