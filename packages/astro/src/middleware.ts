import { AgentFriendlyMiddleware, fromWebRequest } from "@agent-friendly/core";

import type { AgentFriendlyConfig } from "@agent-friendly/core";
import type { APIContext, MiddlewareNext } from "astro";

/**
 * @agent-friendly/astro — Astro Middleware
 *
 * ```typescript
 * // src/middleware.ts
 * import { createAgentFriendlyMiddleware } from "@agent-friendly/astro";
 *
 * export const onRequest = createAgentFriendlyMiddleware({ content: { markdown: true } });
 * ```
 *
 * Pages can read who is asking from `Astro.locals.agentFriendly` or with
 * `getAgentContext()`. To offer tools, pass an `AgentFriendlyMiddleware` instance.
 *
 * Only pages rendered on demand can respond to agents. A prerendered page is a file that
 * the web server sends to everybody without running any code.
 */
export function createAgentFriendlyMiddleware(
  config: AgentFriendlyConfig | AgentFriendlyMiddleware = {},
): (context: APIContext, next: MiddlewareNext) => Promise<Response> {
  const sdk = AgentFriendlyMiddleware.from(config);

  return async function onRequest(context, next): Promise<Response> {
    if (isPrerendering(context.request)) return next();

    const request = fromWebRequest(context.request, { ip: clientAddressOf(context) });
    return sdk.handle(request, (agentContext) => {
      Object.assign(context.locals, { agentFriendly: agentContext });
      return next();
    });
  };
}

/**
 * During the build, Astro runs the middleware for every static page with a request that has
 * no headers. Real HTTP requests always have one. Without this check, access rules would
 * be applied to the build itself and end up in the generated files.
 */
function isPrerendering(request: Request): boolean {
  return request.headers.keys().next().done === true;
}

/** Astro throws if the server adapter does not provide the address. */
function clientAddressOf(context: APIContext): string | null {
  try {
    return context.clientAddress;
  } catch {
    return null;
  }
}
