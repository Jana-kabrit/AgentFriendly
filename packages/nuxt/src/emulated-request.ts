/**
 * Nitro, the server of Nuxt, sometimes calls the application with an emulated request, which
 * has no network connection:
 *
 * - when the application asks itself, to load data for a page, to prerender it at build time
 *   or to render an error page
 * - for every request on platforms without a Node.js server, such as AWS Lambda, Netlify and
 *   Cloudflare
 */
import { needsBody } from "@agent-friendly/core";
import { finalizeNodeResponse } from "@agent-friendly/core/node";
import { sendWebResponse } from "h3";

import type { AgentFriendlyMiddleware, ProcessResult } from "@agent-friendly/core";
import type { H3Event } from "h3";
import type { IncomingHttpHeaders } from "node:http";

/** What Nitro adds to the objects of h3 and Node.js. */
interface EmulatedRequest {
  /** `event.context` of the request that caused this one, if the application passed it on. */
  readonly __unenv__?: Record<string, unknown>;
  readonly body?: unknown;
  /** Path and query as requested, also if the application has a base URL. */
  readonly originalUrl?: string;
}
interface NitroEvent {
  /** Keeps a serverless function running until the promise has settled. */
  waitUntil(promise: Promise<unknown>): void;

  /** Requests a path of this application and passes `event.context` on. */
  fetch(
    path: string,
    init: {
      method: string | undefined;
      headers: IncomingHttpHeaders;
      body: unknown;
    },
  ): Promise<Response>;
}

export function isEmulated(event: H3Event): boolean {
  return !event.node.res.socket;
}

/** A value in `event.context` of the request that caused this one, or undefined. */
export function valueFromCaller(event: H3Event, key: string): unknown {
  return (event.node.req as EmulatedRequest).__unenv__?.[key];
}

/** Requests of a client have at least one of these. The platforms add the address. */
const CLIENT_HEADERS = ["user-agent", "x-forwarded-for", "cf-connecting-ip"];

/**
 * Whether the application asks itself. Rules for agents do not apply then: a person's page
 * would lose its data, and an agent's page is converted and masked as a whole anyway.
 */
export function isInternalRequest(event: H3Event): boolean {
  if (!isEmulated(event)) return false;
  const { headers, url } = event.node.req;
  const isFromClient = CLIENT_HEADERS.some((name) => name in headers);
  return !isFromClient || url?.startsWith("/__nuxt_error") === true;
}

/** Serverless functions may stop after the response, so buffered events are written now. */
export function writeAnalytics(sdk: AgentFriendlyMiddleware, event: H3Event): void {
  (event as unknown as NitroEvent).waitUntil(sdk.flush());
}

/**
 * Apply the decision of the pipeline to an emulated response. Nitro reads it as soon as the
 * route handler has finished, which is too early to rewrite the body. If that is necessary,
 * this requests the page from the application and sends the result.
 */
export async function finalizeEmulatedResponse(
  sdk: AgentFriendlyMiddleware,
  result: ProcessResult,
  event: H3Event,
): Promise<void> {
  const { req: request, res: response } = event.node;
  if (!needsBody(result)) {
    finalizeNodeResponse(sdk, result, response);
    // Node.js calls this before it sends the headers, but an emulated response does not.
    response.once("finish", () => {
      response.writeHead(response.statusCode);
      writeAnalytics(sdk, event);
    });
    return;
  }

  const { body, originalUrl } = request as EmulatedRequest;
  const { method, headers } = request;
  const page = await (event as unknown as NitroEvent).fetch(originalUrl ?? event.path, {
    method,
    headers,
    body,
  });
  const finalizedPage = await sdk.finalize(result, page);
  // The page already contains the headers that other middleware has set.
  for (const name of response.getHeaderNames()) response.removeHeader(name);
  await sendWebResponse(event, finalizedPage);
  writeAnalytics(sdk, event);
}
