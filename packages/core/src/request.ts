import type { AgentRequest } from "./types/agent-request.js";

/** Largest tool-call body the SDK reads, in characters. */
export const MAX_REQUEST_BODY_LENGTH = 1_000_000;

/**
 * Reduce a raw request path to the one canonical form that rules are written against:
 * percent-decoded, no duplicate slashes, no "." or ".." segments, no trailing slash.
 *
 * Without this, `/%61dmin/users` or `//admin/users` would slip past a rule for `/admin/**`
 * and still reach the admin route.
 */
export function normalizePath(rawPath: string): string {
  const segments: string[] = [];
  for (const segment of decodePath(rawPath).split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") segments.pop();
    else segments.push(segment);
  }
  return `/${segments.join("/")}`;
}

/** Decode each segment on its own, so one malformed escape does not disable decoding for the rest. */
function decodePath(rawPath: string): string {
  return rawPath
    .split("/")
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    })
    .join("/");
}

/** Options for building an {@link AgentRequest} from a Web-standard `Request`. */
export interface WebRequestOptions {
  /** Address of the client, if the platform exposes it. */
  readonly ip?: string | null;
  /** Public URL of the request, when it differs from `request.url` (for example behind a proxy). */
  readonly publicUrl?: string;
}

/** Translate a Web-standard `Request` (Hono, Next.js, Astro, Workers, Deno, Bun). */
export function fromWebRequest(request: Request, options: WebRequestOptions = {}): AgentRequest {
  const url = new URL(options.publicUrl ?? request.url);
  const headers = Object.fromEntries(request.headers.entries());
  return {
    method: request.method.toUpperCase(),
    url: url.href,
    path: url.pathname,
    headers,
    body: null,
    readBody: () => readText(chunksOf(request.clone().body)),
    query: Object.fromEntries(url.searchParams.entries()),
    ip: options.ip ?? forwardedClientIp(headers),
  };
}

/**
 * Read a request body as text. Stops soon after `MAX_REQUEST_BODY_LENGTH`, because the caller
 * rejects anything longer.
 */
export async function readText(chunks: AsyncIterable<Uint8Array | string>): Promise<string> {
  const decoder = new TextDecoder();
  let text = "";
  for await (const chunk of chunks) {
    text += typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true });
    if (text.length > MAX_REQUEST_BODY_LENGTH) break;
  }
  return text + decoder.decode();
}

async function* chunksOf(body: ReadableStream<Uint8Array> | null): AsyncGenerator<Uint8Array> {
  if (!body) return;
  const reader = body.getReader();
  try {
    for (let { done, value } = await reader.read(); !done; { done, value } = await reader.read()) {
      if (value) yield value;
    }
  } finally {
    // Not awaited: for a cloned request, this only settles once the original is read as well.
    reader.cancel().catch(() => undefined);
  }
}

/**
 * The client address reported by a reverse proxy. Clients can forge these headers when no
 * trusted proxy overwrites them, so adapters pass the platform's own value when there is one.
 */
export function forwardedClientIp(headers: Readonly<Record<string, string>>): string | null {
  return headers["x-forwarded-for"]?.split(",")[0]?.trim() || headers["x-real-ip"] || null;
}
