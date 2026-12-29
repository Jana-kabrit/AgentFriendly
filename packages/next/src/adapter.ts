import {
  agentContextStorage,
  AgentFriendlyMiddleware,
  fromWebRequest,
  needsBody,
  toWebResponse,
} from "@agent-friendly/core";
import { NextResponse } from "next/server";

import type { AgentFriendlyConfig, AgentRequest, ProcessResult } from "@agent-friendly/core";
import type { NextFetchEvent, NextRequest } from "next/server";

/**
 * Marks a request that the middleware has already dealt with, so that neither the
 * middleware nor `withAgentFriendly` applies the rules or records the visit again.
 *
 * A client can send this header too, and is then served like a browser. That gives it
 * nothing it could not have by sending a browser's User-Agent.
 */
const INTERNAL_REQUEST_HEADER = "x-agentfriendly-internal";

/**
 * @agent-friendly/next — Next.js Adapter
 *
 * ```typescript
 * // proxy.ts (Next.js 16) or middleware.ts (Next.js 14 and 15), next to the app directory
 * import { createAgentFriendlyMiddleware } from "@agent-friendly/next";
 *
 * export default createAgentFriendlyMiddleware({ content: { markdown: true } });
 *
 * export const config = {
 *   matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
 * };
 * ```
 *
 * People's requests continue to the page as usual. Next.js does not let middleware change
 * the body of a page, so when an agent needs a different body, the adapter requests the
 * page from the application, rewrites it, and answers with the result.
 *
 * To offer tools, pass an `AgentFriendlyMiddleware` instance with registered tools.
 */
export function createAgentFriendlyMiddleware(
  config: AgentFriendlyConfig | AgentFriendlyMiddleware = {},
): (request: NextRequest, event: NextFetchEvent) => Promise<Response> {
  const sdk = AgentFriendlyMiddleware.from(config);

  return async function agentFriendlyMiddleware(request, event): Promise<Response> {
    if (request.headers.has(INTERNAL_REQUEST_HEADER)) return NextResponse.next();

    const result = await sdk.process(toAgentRequest(request));
    let response: Response;
    if (result.earlyResponse) {
      response = toWebResponse(result.earlyResponse, request.method);
    } else if (needsBody(result)) {
      response = await sdk.finalize(result, await fetchFromApplication(request));
    } else {
      response = continueToPage(request, result.instructions);
      sdk.recordResponse(result, response.status);
    }
    event.waitUntil(sdk.flush());
    return response;
  };
}

/**
 * Apply all layers to a single Route Handler, without a middleware file:
 *
 * ```typescript
 * // app/reports/route.ts
 * export const GET = withAgentFriendly(async (request) => {
 *   const agent = getAgentContext();
 *   return new Response("<html>...</html>", { headers: { "Content-Type": "text/html" } });
 * }, { access: { agentTypes: { "training-crawler": "deny-all" } } });
 * ```
 */
export function withAgentFriendly<RouteContext>(
  handler: (request: NextRequest, context: RouteContext) => Promise<Response> | Response,
  config: AgentFriendlyConfig | AgentFriendlyMiddleware = {},
): (request: NextRequest, context: RouteContext) => Promise<Response> {
  const sdk = AgentFriendlyMiddleware.from(config);

  return async function agentFriendlyHandler(request, context): Promise<Response> {
    const agentRequest = toAgentRequest(request);
    if (request.headers.has(INTERNAL_REQUEST_HEADER)) {
      // The middleware has applied its rules, and rewrites the response if necessary.
      const agentContext = await sdk.identify(agentRequest);
      return agentContextStorage.run(agentContext, () => handler(request, context));
    }
    return sdk.handle(agentRequest, () => handler(request, context));
  };
}

function toAgentRequest(request: NextRequest): AgentRequest {
  const { headers, nextUrl } = request;
  // Behind a proxy or `next start`, request.url has the internal host name.
  const publicUrl = new URL(nextUrl.href);
  const host = headers.get("x-forwarded-host") ?? headers.get("host");
  const protocol = headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const candidate = `${protocol ?? publicUrl.protocol.replace(":", "")}://${host}${nextUrl.pathname}${nextUrl.search}`;
  return fromWebRequest(request, {
    publicUrl: URL.canParse(candidate) ? candidate : publicUrl.href,
  });
}

/** Let Next.js render the page, with the headers of the decision added to its response. */
function continueToPage(
  request: NextRequest,
  { headers, variesByAccept }: ProcessResult["instructions"],
): NextResponse {
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set(INTERNAL_REQUEST_HEADER, "1");
  const response = NextResponse.next({ headers, request: { headers: requestHeaders } });
  // The content type is not known yet, but the path is one that has a markdown version.
  if (variesByAccept) response.headers.append("vary", "Accept");
  return response;
}

/** Request the same page from this application, as a browser would receive it. */
async function fetchFromApplication(request: NextRequest): Promise<Response> {
  const headers = new Headers(request.headers);
  headers.set(INTERNAL_REQUEST_HEADER, "1");
  headers.set("accept-encoding", "identity");
  const host = request.headers.get("host");
  if (host && !headers.has("x-forwarded-host")) headers.set("x-forwarded-host", host);
  for (const name of CONNECTION_HEADERS) headers.delete(name);

  const hasBody = request.method !== "GET" && request.method !== "HEAD";
  const response = await fetch(request.nextUrl, {
    method: request.method,
    headers,
    redirect: "manual",
    cache: "no-store",
    ...(hasBody ? { body: request.body, duplex: "half" } : {}),
  } as RequestInit);

  // `fetch` has already decoded the body, so these no longer describe it.
  const responseHeaders = new Headers(response.headers);
  for (const name of [...CONNECTION_HEADERS, "content-encoding"]) responseHeaders.delete(name);
  return new Response(response.body, { status: response.status, headers: responseHeaders });
}

/** Headers that belong to one connection and must not be copied to another. */
const CONNECTION_HEADERS = [
  "connection",
  "content-length",
  "host",
  "keep-alive",
  "transfer-encoding",
  "upgrade",
];
