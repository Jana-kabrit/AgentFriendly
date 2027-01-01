import { AgentFriendlyMiddleware } from "@agent-friendly/core";
import {
  finalizeNodeResponse,
  fromNodeRequest,
  sendEarlyResponse,
} from "@agent-friendly/core/node";
import { defineEventHandler, getRequestIP, getRequestURL, readRawBody } from "h3";

import {
  finalizeEmulatedResponse,
  isEmulated,
  isInternalRequest,
  valueFromCaller,
  writeAnalytics,
} from "./emulated-request.js";

import type { AgentContext, AgentFriendlyConfig } from "@agent-friendly/core";
import type { EventHandler, H3Event } from "h3";

/** The key in `event.context` that holds the AgentContext. */
const AGENT_CONTEXT_KEY = "agentFriendly";

/**
 * Get the AgentContext of a request. When a page loads data from a route of the same
 * application, `useFetch` passes the context on, and with `$fetch` it is null.
 */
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
    const callerContext = valueFromCaller(event, AGENT_CONTEXT_KEY);
    if (callerContext !== undefined || isInternalRequest(event)) {
      event.context[AGENT_CONTEXT_KEY] = callerContext;
      return;
    }

    const options = { xForwardedHost: true, xForwardedProto: true };
    const agentRequest = fromNodeRequest(request, {
      origin: getRequestURL(event, options).origin,
      target: request.url ?? "/",
      ip: getRequestIP(event, { xForwardedFor: true }) ?? null,
    });
    // An emulated request cannot be read as a stream.
    const readBody = async (): Promise<string> => (await readRawBody(event)) ?? "";
    const result = await sdk.process(
      isEmulated(event) ? { ...agentRequest, readBody } : agentRequest,
    );
    event.context[AGENT_CONTEXT_KEY] = result.context;

    // h3 continues with the next handler unless the response has been sent.
    if (result.earlyResponse) {
      sendEarlyResponse(request, response, result.earlyResponse);
      if (isEmulated(event)) writeAnalytics(sdk, event);
    } else if (isEmulated(event)) {
      await finalizeEmulatedResponse(sdk, result, event);
    } else {
      finalizeNodeResponse(sdk, result, response);
    }
  });
}
