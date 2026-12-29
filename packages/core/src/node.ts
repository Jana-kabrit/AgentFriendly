/**
 * Building blocks for adapters of frameworks that use Node.js request and response
 * objects (Express, h3). Kept out of the main entry point, which also has to load on
 * runtimes without `node:stream`.
 */
import { PassThrough, Readable, Writable } from "node:stream";
import { pipeline } from "node:stream/promises";

import { forwardedClientIp, MAX_REQUEST_BODY_LENGTH } from "./request.js";
import { applyResponseHeaders, BODILESS_STATUSES, needsBody } from "./response.js";

import type { AgentFriendlyMiddleware, ProcessResult } from "./middleware.js";
import type { AgentRequest } from "./types/agent-request.js";
import type { HandledResponse } from "./types/agent-response.js";
import type { IncomingMessage, OutgoingHttpHeaders, ServerResponse } from "node:http";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";

// ---------------------------------------------------------------------------
// Request
// ---------------------------------------------------------------------------

export interface NodeRequestOptions {
  /** Scheme and host the client used, e.g. "https://example.com". */
  readonly origin: string;
  /** Request target from the first line of the request, e.g. "/docs?page=2". */
  readonly target: string;
  /** Address of the client, if the framework has determined it. */
  readonly ip?: string | null | undefined;
  /** Result of a body parser that has already consumed the stream. */
  readonly parsedBody?: unknown;
}

/** Translate a Node.js request. */
export function fromNodeRequest(
  request: Pick<IncomingMessage, "method" | "headers"> & AsyncIterable<Uint8Array | string>,
  options: NodeRequestOptions,
): AgentRequest {
  const url = absoluteUrl(options.origin, options.target);
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(request.headers)) {
    if (value !== undefined) headers[name] = Array.isArray(value) ? value.join(", ") : value;
  }

  const { parsedBody } = options;
  return {
    method: (request.method ?? "GET").toUpperCase(),
    url: url.href,
    path: url.pathname,
    headers,
    body: null,
    readBody: async () => {
      if (parsedBody === undefined) return readText(request);
      return typeof parsedBody === "string" ? parsedBody : JSON.stringify(parsedBody);
    },
    query: Object.fromEntries(url.searchParams.entries()),
    ip: options.ip ?? forwardedClientIp(headers),
  };
}

/** The client controls both parts, so either can be unusable. */
function absoluteUrl(origin: string, target: string): URL {
  // A proxy-style request names the full URL: GET http://example.com/docs HTTP/1.1
  if (/^https?:\/\//i.test(target) && URL.canParse(target)) return new URL(target);
  // Joining as text, because resolving would read "//admin/users" as the host "admin".
  const path = target.startsWith("/") ? target : `/${target}`;
  const candidates = [`${origin}${path}`, `http://localhost${path}`];
  return new URL(candidates.find((candidate) => URL.canParse(candidate)) ?? "http://localhost/");
}

async function readText(stream: AsyncIterable<Uint8Array | string>): Promise<string> {
  const decoder = new TextDecoder();
  let text = "";
  for await (const chunk of stream) {
    text += typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true });
    // Stop early: the caller rejects anything over the limit.
    if (text.length > MAX_REQUEST_BODY_LENGTH) break;
  }
  return text + decoder.decode();
}

// ---------------------------------------------------------------------------
// Response
// ---------------------------------------------------------------------------

/** Send a response of the pipeline itself. */
export function sendEarlyResponse(
  request: Pick<IncomingMessage, "method">,
  response: ServerResponse,
  { status, headers, body }: HandledResponse,
): void {
  response.statusCode = status;
  for (const [name, value] of Object.entries(headers)) response.setHeader(name, value);
  response.end(request.method === "HEAD" ? undefined : (body ?? undefined));
}

/**
 * Apply the decision of the pipeline to whatever the route handler is going to send,
 * regardless of whether it uses `end()`, `write()`, a stream or a framework helper.
 */
export function finalizeNodeResponse(
  sdk: AgentFriendlyMiddleware,
  result: ProcessResult,
  response: ServerResponse,
): void {
  if (needsBody(result)) {
    interceptBody(response, (original) => sdk.finalize(result, original));
  } else {
    beforeHeadersAreSent(response, () => {
      applyResponseHeaders(headerAccess(response), result);
      sdk.recordResponse(result, response.statusCode);
    });
  }
}

/** The part of the `Headers` interface that the core needs, on top of a Node.js response. */
function headerAccess(response: ServerResponse): Pick<Headers, "get" | "set"> {
  return {
    get: (name) => response.getHeader(name)?.toString() ?? null,
    set: (name, value) => void response.setHeader(name, value),
  };
}

/** Node.js calls `writeHead` on the response object right before it sends the headers. */
function beforeHeadersAreSent(response: ServerResponse, callback: () => void): void {
  const originalWriteHead = response.writeHead;
  response.writeHead = function writeHead(this: ServerResponse, ...parameters: unknown[]) {
    response.writeHead = originalWriteHead;
    applyWriteHeadParameters(response, parameters);
    callback();
    return originalWriteHead.call(response, response.statusCode);
  } as ServerResponse["writeHead"];
}

/** `writeHead(status, statusMessage?, headers?)` as assignments that can still be changed. */
function applyWriteHeadParameters(response: ServerResponse, parameters: unknown[]): void {
  const [status, ...rest] = parameters;
  response.statusCode = status as number;
  if (typeof rest[0] === "string") response.statusMessage = rest.shift() as string;

  const headers = rest[0] as OutgoingHttpHeaders | string[] | undefined;
  if (Array.isArray(headers)) {
    // A flat list of names and values, which may repeat a name.
    for (let index = 0; index < headers.length; index += 2) {
      response.appendHeader(headers[index] ?? "", headers[index + 1] ?? "");
    }
    return;
  }
  for (const [name, value] of Object.entries(headers ?? {})) {
    if (value !== undefined) response.setHeader(name, value);
  }
}

/**
 * Redirect everything the route handler writes through `rewrite`.
 *
 * The handler's output becomes the body stream of a Web-standard `Response`. `rewrite`
 * may read it completely, which it does to convert a page, or pass the stream on, in which
 * case a large download is not held in memory.
 */
function interceptBody(
  response: ServerResponse,
  rewrite: (original: Response) => Promise<Response>,
): void {
  const { write, end, writeHead, flushHeaders } = response;
  /** The way to the client, which the handler no longer has. */
  const client = new Writable({
    write: (chunk, encoding, callback) => void write.call(response, chunk, encoding, callback),
    final: (callback) => void end.call(response, undefined, "utf-8", () => callback()),
  });
  const handlerOutput = new PassThrough();
  handlerOutput.on("drain", () => response.emit("drain"));
  response.once("close", () => {
    handlerOutput.destroy();
    client.destroy();
  });

  /** The first output of the handler means that status and headers are final. */
  let isStarted = false;
  const start = (): void => {
    if (isStarted) return;
    isStarted = true;
    rewrite(toWebStandardResponse(response, handlerOutput))
      .then(async (rewritten) => {
        // Node.js itself calls these when the first chunk is written.
        Object.assign(response, { writeHead, flushHeaders });
        replaceHead(response, rewritten);
        const body = rewritten.body as unknown as NodeReadableStream | null;
        await pipeline(body ? Readable.fromWeb(body) : Readable.from([]), client);
      })
      .catch((error: unknown) => {
        if (response.closed) return; // The client went away, so there is nobody to answer.
        console.error("[@agent-friendly/core] The response could not be sent:", error);
        response.destroy();
      });
  };

  Object.assign(response, {
    writeHead: (...parameters: unknown[]) => {
      applyWriteHeadParameters(response, parameters);
      return response;
    },
    flushHeaders: start,
    write: (...parameters: Parameters<PassThrough["write"]>) => {
      start();
      return handlerOutput.write(...parameters);
    },
    end: (...parameters: Parameters<PassThrough["end"]>) => {
      start();
      handlerOutput.end(...parameters);
      return response;
    },
  });
}

function toWebStandardResponse(response: ServerResponse, body: Readable): Response {
  const headers = new Headers();
  for (const [name, value] of Object.entries(response.getHeaders())) {
    for (const item of [value].flat()) headers.append(name, String(item));
  }
  const hasBody = !BODILESS_STATUSES.has(response.statusCode);
  return new Response(hasBody ? (Readable.toWeb(body) as unknown as ReadableStream) : null, {
    status: response.statusCode,
    headers,
  });
}

/** Give a Node.js response the status and headers of a Web-standard one. */
function replaceHead(response: ServerResponse, { status, headers }: Response): void {
  response.statusCode = status;
  for (const name of response.getHeaderNames()) response.removeHeader(name);
  for (const [name, value] of headers) {
    if (name !== "set-cookie") response.setHeader(name, value);
  }
  const cookies = headers.getSetCookie();
  if (cookies.length > 0) response.setHeader("set-cookie", cookies);
}
