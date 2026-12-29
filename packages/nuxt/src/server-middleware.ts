import { AgentFriendlyMiddleware } from "@agent-friendly/core";
import {
  finalizeNodeResponse,
  fromNodeRequest,
  sendEarlyResponse,
} from "@agent-friendly/core/node";
import { defineEventHandler, getRequestIP, getRequestURL } from "h3";

import type { AgentContext, AgentFriendlyConfig } from "@agent-friendly/core";
import type { EventHandler, H3Event } from "h3";

/** The key in `event.context` that holds the AgentContext. */
const AGENT_CONTEXT_KEY = "agentFriendly";

/** Get the AgentContext of a request, or null if the middleware did not run. */
export function getAgentContext(event: H3Event): AgentContext | null {
  return (event.context[AGENT_CONTEXT_KEY] as AgentContext | undefined) ?? null;
}

/**
 * Create a server middleware that applies the SDK to all pages and API routes:
 *
 * ```typescript
 * // server/middleware/agent-friendly.ts
 * import { AgentFriendlyMiddleware, createH3Middleware } from "@agent-friendly/nuxt/server";
 *
 * const agentFriendly = new AgentFriendlyMiddleware({ access: { deny: ["/admin/**"] } });
 * agentFriendly.registerTool({ tool: "searchProducts", description: "..." }, search);
 *
 * export default createH3Middleware(agentFriendly);
 * ```
 *
 * The Nuxt module does this for you when you do not need tools.
 */
export function createH3Middleware(
  config: AgentFriendlyConfig | AgentFriendlyMiddleware = {},
): EventHandler {
  const sdk = AgentFriendlyMiddleware.from(config);

  return defineEventHandler(async (event) => {
    const { req: request, res: response } = event.node;
    const options = { xForwardedHost: true, xForwardedProto: true };
    const result = await sdk.process(
      fromNodeRequest(request, {
        origin: getRequestURL(event, options).origin,
        target: request.url ?? "/",
        ip: getRequestIP(event, { xForwardedFor: true }) ?? null,
      }),
    );
    event.context[AGENT_CONTEXT_KEY] = result.context;

    // h3 continues with the next handler unless the response has been sent.
    if (result.earlyResponse) sendEarlyResponse(request, response, result.earlyResponse);
    else finalizeNodeResponse(sdk, result, response);
  });
}
