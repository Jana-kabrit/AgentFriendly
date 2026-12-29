import { AgentFriendlyMiddleware, fromWebRequest } from "@agent-friendly/core";

import type { AgentContext, AgentFriendlyConfig } from "@agent-friendly/core";
import type { Context, MiddlewareHandler } from "hono";

/** The Hono context variable that holds the AgentContext. */
const AGENT_CONTEXT_KEY = "agentFriendlyContext";

/** Get the AgentContext of a Hono request, or null if the middleware did not run. */
export function getAgentContext(context: Context): AgentContext | null {
  return (context.get(AGENT_CONTEXT_KEY) as AgentContext | undefined) ?? null;
}

/**
 * @agent-friendly/hono — Hono Middleware Adapter
 *
 * ```typescript
 * const app = new Hono();
 * app.use("*", createAgentFriendlyMiddleware({ content: { markdown: true } }));
 *
 * app.get("/docs", (context) => {
 *   const agent = getAgentContext(context);
 *   return context.html("<html>...</html>"); // agents receive markdown
 * });
 * ```
 *
 * To offer tools, pass an `AgentFriendlyMiddleware` instance with registered tools.
 *
 * On Cloudflare Workers, set `compatibility_flags = ["nodejs_compat"]` (or
 * `"nodejs_als"`), which provides AsyncLocalStorage.
 */
export function createAgentFriendlyMiddleware(
  config: AgentFriendlyConfig | AgentFriendlyMiddleware = {},
): MiddlewareHandler {
  const sdk = AgentFriendlyMiddleware.from(config);

  return async function agentFriendlyMiddleware(context, next): Promise<void> {
    const webRequest = fromWebRequest(context.req.raw, {
      ip: context.req.header("cf-connecting-ip") ?? null,
    });
    // Hono keeps the text if other middleware has already read the body.
    const request = context.req.raw.bodyUsed
      ? { ...webRequest, readBody: () => context.req.text() }
      : webRequest;

    let isRouteHandled = false;
    const response = await sdk.handle(request, async (agentContext) => {
      context.set(AGENT_CONTEXT_KEY, agentContext);
      await next();
      isRouteHandled = true;
      return context.res;
    });

    // Assigning to `context.res` copies the headers of the previous response into the new
    // one. A finalized response already contains them, except those that no longer fit.
    if (isRouteHandled) context.res = undefined;
    context.res = response;
    flushAfterResponse(sdk, context);
  };
}

/** Workers stop when the response is sent, so buffered events have to be written now. */
function flushAfterResponse(sdk: AgentFriendlyMiddleware, context: Context): void {
  try {
    context.executionCtx.waitUntil(sdk.flush());
  } catch {
    // Not on Workers: Hono throws when there is no execution context. The timer flushes.
  }
}
