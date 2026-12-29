/** The Node.js building blocks against a real HTTP server, with every way to send a response. */
import { createServer, get } from "node:http";
import { connect } from "node:net";
import { Readable } from "node:stream";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AgentFriendlyMiddleware } from "../src/middleware.js";
import { finalizeNodeResponse, fromNodeRequest, sendEarlyResponse } from "../src/node.js";

import { BROWSER_HEADERS, GPTBOT_USER_AGENT } from "./support.js";

import type { AgentFriendlyConfig } from "../src/types/config.js";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

const PAGE = "<html><body><h1>Title</h1><p>Mail jane@corp.example</p></body></html>";
const AGENT = { "user-agent": GPTBOT_USER_AGENT };

type RouteHandler = (request: IncomingMessage, response: ServerResponse) => void;

const servers: Server[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.close();
  vi.restoreAllMocks();
});

async function serve(config: AgentFriendlyConfig, handler: RouteHandler): Promise<string> {
  const sdk = new AgentFriendlyMiddleware(config);
  const server = createServer((request, response) => {
    void (async () => {
      const origin = `http://${request.headers.host}`;
      const result = await sdk.process(
        fromNodeRequest(request, { origin, target: request.url ?? "/" }),
      );
      if (result.earlyResponse) return sendEarlyResponse(request, response, result.earlyResponse);
      finalizeNodeResponse(sdk, result, response);
      handler(request, response);
    })();
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

describe("every way to send a page", () => {
  const waysToSend: Array<[string, RouteHandler]> = [
    [
      "setHeader and end",
      (_request, response) => response.setHeader("content-type", "text/html").end(PAGE),
    ],
    [
      "writeHead with headers",
      (_request, response) => response.writeHead(200, { "content-type": "text/html" }).end(PAGE),
    ],
    [
      "writeHead with a message and a flat header list",
      (_request, response) =>
        response.writeHead(200, "Fine", ["content-type", "text/html"] as never).end(PAGE),
    ],
    [
      "several writes with encodings",
      (_request, response) => {
        response.setHeader("content-type", "text/html; charset=utf-8");
        response.write(PAGE.slice(0, 20), "utf-8");
        response.write(Buffer.from(PAGE.slice(20, 40)));
        setTimeout(() => response.end(PAGE.slice(40)), 10);
      },
    ],
    [
      "a piped stream",
      (_request, response) => {
        response.setHeader("content-type", "text/html");
        Readable.from([PAGE.slice(0, 30), PAGE.slice(30)]).pipe(response);
      },
    ],
    [
      "flushHeaders before the body",
      (_request, response) => {
        response.setHeader("content-type", "text/html").flushHeaders();
        setTimeout(() => response.end(PAGE), 10);
      },
    ],
  ];

  it.each(waysToSend)("%s: markdown and masked for agents", async (_label, handler) => {
    const url = await serve({ privacy: { enabled: true } }, handler);
    const response = await fetch(url, { headers: AGENT });
    expect(response.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    expect(await response.text()).toBe("# Title\n\nMail [EMAIL]\n");
  });

  it.each(waysToSend)("%s: unchanged for people", async (_label, handler) => {
    const url = await serve({ privacy: { enabled: true } }, handler);
    const response = await fetch(url, { headers: BROWSER_HEADERS });
    expect(await response.text()).toBe(PAGE);
    expect(response.headers.get("vary")).toBe("Accept");
  });
});

describe("other responses to agents", () => {
  it("keep cookies, status and custom headers", async () => {
    const url = await serve({}, (_request, response) => {
      response.statusCode = 404;
      response.setHeader("set-cookie", ["a=1", "b=2"]);
      response.setHeader("content-type", "text/html");
      response.setHeader("content-length", PAGE.length);
      response.end(PAGE);
    });
    const response = await fetch(url, { headers: AGENT });
    expect(response.status).toBe(404);
    expect(response.headers.getSetCookie()).toEqual(["a=1", "b=2"]);
    expect(await response.text()).toContain("# Title");
  });

  it("work without a body", async () => {
    const url = await serve({}, (_request, response) => response.writeHead(204).end());
    expect((await fetch(url, { headers: AGENT })).status).toBe(204);
  });

  it("stream large downloads without holding them back", async () => {
    let finishDownload = (): void => {};
    const url = await serve({}, (_request, response) => {
      response.setHeader("content-type", "application/octet-stream");
      response.write(Buffer.alloc(1000, 1));
      finishDownload = () => response.end(Buffer.alloc(5_000_000, 2));
    });
    const response = await fetch(url, { headers: AGENT });
    const reader = (response.body as ReadableStream<Uint8Array>).getReader();
    const firstChunk = await reader.read();
    expect(firstChunk.value?.length).toBe(1000);
    finishDownload();
    let receivedLength = firstChunk.value?.length ?? 0;
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      receivedLength += chunk.value.length;
    }
    expect(receivedLength).toBe(5_001_000);
  });

  it("answer HEAD with the headers of the page", async () => {
    const url = await serve({}, (_request, response) =>
      response.setHeader("content-type", "text/html").setHeader("content-length", 70).end(),
    );
    const response = await fetch(url, { method: "HEAD", headers: AGENT });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-length")).toBe("70");
  });

  it("stop quietly when the agent disconnects", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    let isClosed = false;
    const url = await serve({}, (_request, response) => {
      response.once("close", () => (isClosed = true));
      response.setHeader("content-type", "text/plain");
      Readable.from(
        (async function* () {
          for (;;) {
            await new Promise((resolve) => setTimeout(resolve, 1));
            yield "x".repeat(10_000);
          }
        })(),
      ).pipe(response);
    });
    await new Promise<void>((resolve) => {
      const request = get(url, { headers: AGENT }, (response) =>
        response.once("data", () => {
          request.destroy();
          resolve();
        }),
      );
      request.on("error", () => {});
    });
    await vi.waitFor(() => expect(isClosed).toBe(true));
    expect(log).not.toHaveBeenCalled();
  });
});

describe("payment", () => {
  const facilitatorCalls: string[] = [];
  const realFetch = globalThis.fetch;
  beforeEach(() => {
    facilitatorCalls.length = 0;
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (!url.startsWith("https://facilitator.example/")) return realFetch(url, init);
      facilitatorCalls.push(url.split("/").at(-1) ?? "");
      return Response.json({ isValid: true, success: false, errorReason: "insufficient_funds" });
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("is settled before any content leaves, also for handlers that stream", async () => {
    const url = await serve(
      {
        monetization: {
          enabled: true,
          walletAddress: "0x1",
          facilitator: { url: "https://facilitator.example" },
          routes: { "/**": { price: 1 } },
        },
      },
      (_request, response) => {
        response.write("paid ");
        response.end("content");
      },
    );
    const challenge = await fetch(url, { headers: AGENT });
    const terms = JSON.parse(atob(challenge.headers.get("payment-required") ?? "")) as {
      accepts: unknown[];
    };
    const payment = { x402Version: 2, accepted: terms.accepts[0], payload: {} };
    const headers = { ...AGENT, "payment-signature": btoa(JSON.stringify(payment)) };
    const response = await fetch(url, { headers });
    expect(facilitatorCalls).toEqual(["verify", "settle"]);
    expect(response.status).toBe(402);
    expect(await response.text()).not.toContain("content");
  });
});

/** Send a request byte for byte, because `fetch` would clean it up. */
function sendRaw(url: string, requestLine: string, host = "shop.example"): Promise<string> {
  const { hostname, port } = new URL(url);
  return new Promise((resolve, reject) => {
    let answer = "";
    const socket = connect(Number(port), hostname, () =>
      socket.write(
        `${requestLine} HTTP/1.1\r\nHost: ${host}\r\nUser-Agent: GPTBot/1.0\r\nConnection: close\r\n\r\n`,
      ),
    );
    socket.on("data", (chunk) => (answer += chunk.toString()));
    socket.on("end", () => resolve(answer));
    socket.on("error", reject);
  });
}

describe("unusual request lines", () => {
  const respond: RouteHandler = (_request, response) => response.end("secret");

  it.each([
    "GET /admin/users",
    "GET //admin/users",
    "GET /%61dmin/users",
    "GET /x/../admin/users",
    "GET http://shop.example/admin/users",
    "GET /admin/users?x=1",
  ])("%s does not get past a rule for /admin/**", async (requestLine) => {
    const url = await serve({ access: { deny: ["/admin/**"] } }, respond);
    const answer = await sendRaw(url, requestLine);
    expect(answer).toMatch(/^HTTP\/1\.1 403 /);
    expect(answer).not.toContain("secret");
  });

  it.each(["a b", "[::bad", "", "x".repeat(300)])(
    "are answered normally with the Host header %j",
    async (host) => {
      const url = await serve({}, respond);
      expect(await sendRaw(url, "GET /", host)).toMatch(/^HTTP\/1\.1 200 /);
    },
  );
});

describe("fromNodeRequest", () => {
  const nodeRequest = (body: Buffer[], headers = {}): Parameters<typeof fromNodeRequest>[0] =>
    Object.assign(Readable.from(body), { method: "post", headers });
  const options = { origin: "https://shop.example", target: "/search?q=shoes&q=boots" };

  it("translates method, URL, query and headers", () => {
    const headers = { accept: "text/html", "x-list": ["a", "b"], "x-missing": undefined };
    const request = fromNodeRequest(nodeRequest([], headers), { ...options, ip: "192.0.2.1" });
    expect(request).toMatchObject({
      method: "POST",
      url: "https://shop.example/search?q=shoes&q=boots",
      path: "/search",
      query: { q: "boots" },
      headers: { accept: "text/html", "x-list": "a, b" },
      ip: "192.0.2.1",
    });
    expect(request.headers).not.toHaveProperty("x-missing");
  });

  it("reads characters that are split across chunks", async () => {
    const bytes = Buffer.from('{"name":"Zoë"}');
    const request = fromNodeRequest(
      nodeRequest([bytes.subarray(0, 12), bytes.subarray(12)]),
      options,
    );
    expect(await request.readBody?.()).toBe('{"name":"Zoë"}');
  });

  it("uses the result of a body parser that ran before", async () => {
    const parsed = fromNodeRequest(nodeRequest([]), { ...options, parsedBody: { name: "x" } });
    expect(await parsed.readBody?.()).toBe('{"name":"x"}');
    const text = fromNodeRequest(nodeRequest([]), { ...options, parsedBody: "raw" });
    expect(await text.readBody?.()).toBe("raw");
  });

  it("falls back to the address reported by a proxy", () => {
    const headers = { "x-forwarded-for": "198.51.100.7, 10.0.0.1" };
    expect(fromNodeRequest(nodeRequest([], headers), options).ip).toBe("198.51.100.7");
    expect(fromNodeRequest(nodeRequest([]), options).ip).toBeNull();
  });
});
