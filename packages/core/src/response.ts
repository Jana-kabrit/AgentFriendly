import { htmlToMarkdown, MAX_HTML_LENGTH } from "./content/html-to-markdown.js";
import { maskJsonText, maskTextContent } from "./privacy/masker.js";

import type { ProcessResult } from "./middleware.js";
import type { HandledResponse } from "./types/agent-response.js";
import type { ResolvedConfig } from "./types/config.js";

/** Statuses that must not have a body. `Response` throws if one is given. */
export const BODILESS_STATUSES = new Set([101, 204, 205, 304]);

/**
 * Headers that describe the original body byte for byte. Once the body changes they are
 * wrong, and a wrong ETag would make caches serve markdown to browsers.
 */
const BODY_SPECIFIC_HEADERS = [
  "content-length",
  "content-range",
  "accept-ranges",
  "etag",
  "last-modified",
];

/** Convert an early response of the pipeline to a Web-standard `Response`. */
export function toWebResponse(response: HandledResponse, method: string = "GET"): Response {
  const hasBody = method !== "HEAD" && !BODILESS_STATUSES.has(response.status);
  return new Response(hasBody ? response.body : null, {
    status: response.status,
    headers: response.headers,
  });
}

/** Add a field name to the Vary header, unless it is already there. */
export function appendVary(headers: Pick<Headers, "get" | "set">, fieldName: string): void {
  const current = headers.get("vary") ?? "";
  const names = current.split(",").map((name) => name.trim().toLowerCase());
  if (names.includes("*") || names.includes(fieldName.toLowerCase())) return;
  headers.set("vary", current ? `${current}, ${fieldName}` : fieldName);
}

/** Add the headers of a decision to a response, based on the response's content type. */
export function applyResponseHeaders(
  headers: Pick<Headers, "get" | "set">,
  { instructions }: ProcessResult,
): void {
  for (const [name, value] of Object.entries(instructions.headers)) headers.set(name, value);
  if (instructions.variesByAccept && isHtml(headers.get("content-type"))) {
    // A shared cache must not answer a markdown request with HTML or the reverse.
    appendVary(headers, "Accept");
  }
}

/** Whether the body of the response may have to change, so that an adapter must collect it. */
export function needsBody({ instructions }: ProcessResult): boolean {
  return instructions.convertToMarkdown || instructions.maskPii || instructions.payment !== null;
}

/**
 * Apply the content and privacy layers to a response: convert HTML to markdown, mask
 * personal data, and set the headers that go with it. Never throws; if a page cannot be
 * converted, the agent receives the HTML.
 */
export async function rewriteResponse(
  response: Response,
  result: ProcessResult,
  config: ResolvedConfig,
): Promise<{ response: Response; markdownTokens: number | null }> {
  const { context, instructions, url } = result;
  const headers = new Headers(response.headers);
  const contentType = headers.get("content-type");

  const changesHeaders =
    Object.keys(instructions.headers).length > 0 ||
    (instructions.variesByAccept && isHtml(contentType));
  // Leave everything else alone: a WebSocket upgrade cannot be copied, for example.
  if (response.status < 200 || (!changesHeaders && !needsBody(result))) {
    return { response, markdownTokens: null };
  }
  applyResponseHeaders(headers, result);

  const isTextual = isHtml(contentType) || isJson(contentType) || isText(contentType);
  const isRewritable =
    (instructions.convertToMarkdown && isHtml(contentType)) || (instructions.maskPii && isTextual);
  if (!isRewritable || response.body === null || context.method === "HEAD") {
    return { response: withHeaders(response, headers), markdownTokens: null };
  }
  if ((headers.get("content-encoding") ?? "identity") !== "identity") {
    console.warn(
      `[@agent-friendly/core] ${context.path} is already compressed, so it was sent to an agent unchanged. Register compression before this middleware.`,
    );
    return { response: withHeaders(response, headers), markdownTokens: null };
  }

  const originalBytes = await response.arrayBuffer();
  const originalBody = decodeBody(originalBytes, contentType);
  let body = originalBody;
  let markdownTokens: number | null = null;

  if (instructions.convertToMarkdown && isHtml(contentType) && body.length <= MAX_HTML_LENGTH) {
    try {
      const conversion = htmlToMarkdown(body, url, config.content.stripSelectors);
      body = conversion.markdown;
      markdownTokens = conversion.estimatedTokens;
      headers.set("content-type", "text/markdown; charset=utf-8");
      if (config.content.tokenHeader) headers.set("x-markdown-tokens", String(markdownTokens));
    } catch (error) {
      console.error(`[@agent-friendly/core] Could not convert ${context.path}:`, error);
    }
  }
  if (instructions.maskPii) {
    const mask = isJson(contentType) ? maskJsonText : maskTextContent;
    body = mask(body, config.privacy, context);
  }

  if (body === originalBody) {
    return { response: withHeaders(response, headers, originalBytes), markdownTokens };
  }
  for (const name of BODY_SPECIFIC_HEADERS) headers.delete(name);
  // `Response` encodes text as UTF-8, whatever the encoding of the original was.
  const newContentType = headers.get("content-type") ?? "";
  headers.set("content-type", newContentType.replace(CHARSET, "charset=utf-8"));
  // Several CDNs ignore `Vary: Accept` and cache by URL alone. A shared cache must never
  // hold this version, or it would serve markdown to people.
  makePrivate(headers);
  return { response: withHeaders(response, headers, body), markdownTokens };
}

const CHARSET = /charset=["']?([\w.:-]+)["']?/i;

/** Decode a body with the encoding that its Content-Type names. The default is UTF-8. */
function decodeBody(body: ArrayBuffer, contentType: string | null): string {
  try {
    return new TextDecoder(CHARSET.exec(contentType ?? "")?.[1]).decode(body);
  } catch {
    return new TextDecoder().decode(body); // The name of the encoding is unknown.
  }
}

/** Keep a response out of shared caches, unless its Cache-Control is already that strict. */
export function makePrivate(headers: Headers): void {
  if (!/\b(?:private|no-store)\b/i.test(headers.get("cache-control") ?? "")) {
    headers.set("cache-control", "private");
  }
}

/** Copy a response with other headers and, if given, another body. */
export function withHeaders(
  response: Response,
  headers: Headers,
  body: Response["body"] | ArrayBuffer | string = response.body,
): Response {
  return new Response(BODILESS_STATUSES.has(response.status) ? null : body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function isHtml(contentType: string | null): boolean {
  return /^text\/html\b/i.test(contentType ?? "");
}

/** Except for event streams: they may never end, so their body cannot be collected. */
function isText(contentType: string | null): boolean {
  return /^text\/(?!event-stream\b)/i.test(contentType ?? "");
}

function isJson(contentType: string | null): boolean {
  return /^application\/(?:[\w.-]+\+)?json\b/i.test(contentType ?? "");
}
