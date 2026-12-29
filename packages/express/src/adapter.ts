import { agentContextStorage, AgentFriendlyMiddleware } from "@agent-friendly/core";
import {
  finalizeNodeResponse,
  fromNodeRequest,
  sendEarlyResponse,
} from "@agent-friendly/core/node";

import type { AgentFriendlyConfig } from "@agent-friendly/core";
import type { NextFunction, Request, RequestHandler, Response } from "express";

/**
 * @agent-friendly/express — Express Middleware Adapter
 *
 * Register it before your routes:
 *
 * ```typescript
 * const app = express();
 * app.use(createAgentFriendlyMiddleware({ content: { markdown: true } }));
 *
 * app.get("/docs", (request, response) => {
 *   response.send("<html>...</html>"); // agents receive markdown
 * });
 * ```
 *
 * To offer tools, create the instance yourself:
 *
 * ```typescript
 * const agentFriendly = new AgentFriendlyMiddleware({ ... });
 * agentFriendly.registerTool({ tool: "searchProducts", description: "..." }, search);
 * app.use(createAgentFriendlyMiddleware(agentFriendly));
 * ```
 *
 * Route handlers can read who is asking with `getAgentContext()` or from
 * `response.locals.agentContext`.
 */
export function createAgentFriendlyMiddleware(
  config: AgentFriendlyConfig | AgentFriendlyMiddleware = {},
): RequestHandler {
  const sdk = AgentFriendlyMiddleware.from(config);

  return function agentFriendlyMiddleware(request, response, next): void {
    // Express 4 ignores rejected promises, which would leave the request hanging.
    handleRequest(sdk, request, response, next).catch(next);
  };
}

async function handleRequest(
  sdk: AgentFriendlyMiddleware,
  request: Request,
  response: Response,
  next: NextFunction,
): Promise<void> {
  const result = await sdk.process(
    fromNodeRequest(request, {
      origin: `${request.protocol}://${request.get("host") ?? "localhost"}`,
      target: request.originalUrl,
      ip: request.ip,
      parsedBody: request.body as unknown,
    }),
  );
  response.locals["agentContext"] = result.context;

  if (result.earlyResponse) {
    sendEarlyResponse(request, response, result.earlyResponse);
    return;
  }
  finalizeNodeResponse(sdk, result, response);
  agentContextStorage.run(result.context, next);
}
