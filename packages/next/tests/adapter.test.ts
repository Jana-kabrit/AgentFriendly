import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  AgentFriendlyMiddleware,
  createAgentFriendlyMiddleware,
  getAgentContext,
  withAgentFriendly,
} from "../src/index.js";

import type { AgentFriendlyConfig } from "../src/index.js";
import type { NextFetchEvent } from "next/server";

const PAGE = "<html><body><h1>Docs</h1><p>a@b.io</p></body></html>";
const AGENT = { "user-agent": "GPTBot/1.0", host: "shop.example", "x-forwarded-proto": "https" };
const BROWSER = {
  "user-agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/143.0.0.0 Safari/537.36",
  accept: "text/html",
  "accept-language": "en",
};

const fetchPage = vi.fn<(url: URL, init: RequestInit) => Promise<Response>>();
beforeEach(() => {
  fetchPage.mockReset();
  fetchPage.mockImplementation(
    async () => new Response(PAGE, { headers: { "content-type": "text/html" } }),
  );
  vi.stubGlobal("fetch", fetchPage);
});
afterEach(() => vi.unstubAllGlobals());

const event = { waitUntil: vi.fn() } as unknown as NextFetchEvent;

function run(
  config: AgentFriendlyConfig | AgentFriendlyMiddleware,
  path: string,
  headers: Record<string, string>,
  init: { method?: string; body?: string } = {},
): Promise<Response> {
  const request = new NextRequest(`http://localhost:3000${path}`, { headers, ...init });
  return createAgentFriendlyMiddleware(config)(request, event);
}

const continuesToPage = (response: Response): boolean =>
  response.headers.get("x-middleware-next") === "1";

describe("people", () => {
  it("continue to the page without an extra request", async () => {
    const response = await run({}, "/docs", BROWSER);
    expect(continuesToPage(response)).toBe(true);
    expect(response.headers.get("vary")).toBe("Accept");
    expect(fetchPage).not.toHaveBeenCalled();
  });
});

describe("a visit to a wrapped route handler", () => {
  it.each([
    ["a person", BROWSER],
    ["an agent", AGENT],
  ])("is recorded once for %s", async (_label, headers) => {
    const writeBatch = vi.fn(async (_events: readonly unknown[]) => {});
    const agentFriendly = new AgentFriendlyMiddleware({
      analytics: { adapter: { writeBatch } },
      content: { markdown: false },
    });
    const response = await run(agentFriendly, "/api/products", headers);

    // Next.js passes these headers on to the route handler.
    const forwardedHeaders = new Headers();
    for (const name of response.headers.get("x-middleware-override-headers")?.split(",") ?? []) {
      forwardedHeaders.set(name, response.headers.get(`x-middleware-request-${name}`) ?? "");
    }
    expect(forwardedHeaders.get("user-agent")).toBe(headers["user-agent"]);
    const request = new NextRequest("http://localhost:3000/api/products", {
      headers: forwardedHeaders,
    });
    const handler = vi.fn(() => Response.json({ tier: getAgentContext()?.tier }));
    await withAgentFriendly(handler, agentFriendly)(request, {});
    expect(handler).toHaveBeenCalledOnce();

    await agentFriendly.flush();
    expect(writeBatch.mock.calls.flatMap(([events]) => events)).toHaveLength(1);
  });
});

describe("agents", () => {
  it("receive the page as markdown, requested from this application", async () => {
    const response = await run({}, "/docs?page=2", AGENT);
    expect(await response.text()).toBe("# Docs\n\na@b.io\n");
    const [url, init] = fetchPage.mock.calls[0] ?? [];
    expect(String(url)).toBe("http://localhost:3000/docs?page=2");
    const headers = new Headers(init?.headers);
    expect(headers.get("x-agentfriendly-internal")).toBe("1");
    expect(headers.get("accept-encoding")).toBe("identity");
    expect(headers.get("x-forwarded-host")).toBe("shop.example");
    expect(init?.redirect).toBe("manual");
  });

  it("do not cause a loop", async () => {
    const response = await run({}, "/docs", { ...AGENT, "x-agentfriendly-internal": "1" });
    expect(continuesToPage(response)).toBe(true);
    expect(fetchPage).not.toHaveBeenCalled();
  });

  it("gain nothing but a browser's view from the internal header", async () => {
    const agentFriendly = new AgentFriendlyMiddleware();
    const handler = vi.fn();
    agentFriendly.registerTool({ tool: "ping", description: "" }, handler);
    const headers = { ...AGENT, "x-agentfriendly-internal": "1" };
    const response = await run(agentFriendly, "/agent/tools/ping", headers, { method: "POST" });
    expect(continuesToPage(response)).toBe(true);
    expect(handler).not.toHaveBeenCalled();
  });

  it("continue to the page when its body does not have to change", async () => {
    const response = await run({ content: { markdown: false } }, "/docs", AGENT);
    expect(continuesToPage(response)).toBe(true);
    expect(response.headers.get("content-signal")).toContain("ai-train=no");
    expect(fetchPage).not.toHaveBeenCalled();
  });

  it("have their request body passed on", async () => {
    fetchPage.mockImplementation(async (_url, init) =>
      Response.json({ received: await new Response(init.body as ReadableStream).text() }),
    );
    const config = { privacy: { enabled: true } };
    const init = { method: "POST", body: "from a@b.io" };
    const response = await run(config, "/api/echo", AGENT, init);
    expect(await response.json()).toEqual({ received: "from [EMAIL]" });
  });

  it("receive redirects as redirects", async () => {
    fetchPage.mockImplementation(
      async () => new Response(null, { status: 307, headers: { location: "/login" } }),
    );
    const response = await run({}, "/account", AGENT);
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("/login");
  });

  it("are refused before the page is rendered", async () => {
    const response = await run({ access: { deny: ["/admin/**"] } }, "/admin/users", AGENT);
    expect(response.status).toBe(403);
    expect(fetchPage).not.toHaveBeenCalled();
  });

  it("see links with the public host name", async () => {
    expect(await (await run({}, "/llms.txt", AGENT)).text()).toContain("https://shop.example/");
    const withBrokenHost = await run({}, "/llms.txt", { ...AGENT, host: "a b" });
    expect(withBrokenHost.status).toBe(200);
  });
});

describe("withAgentFriendly", () => {
  const handler = vi.fn(
    async (_request: NextRequest, context: { params: Promise<{ id: string }> }) => {
      const { id } = await context.params;
      const html = `<h1>${id} for ${getAgentContext()?.tier}</h1>`;
      return new Response(html, { headers: { "content-type": "text/html" } });
    },
  );
  const params = { params: Promise.resolve({ id: "7" }) };
  const createRequest = (headers: Record<string, string>): NextRequest =>
    new NextRequest("http://localhost:3000/reports/7", { headers });

  it("applies the layers to one route handler", async () => {
    const response = await withAgentFriendly(handler)(createRequest(AGENT), params);
    expect(await response.text()).toBe("# 7 for known-agent\n");
    const denied = withAgentFriendly(handler, { access: { deny: ["/reports/**"] } });
    expect((await denied(createRequest(AGENT), params)).status).toBe(403);
  });

  it("only provides the context when the middleware is active as well", async () => {
    const headers = { ...AGENT, "x-agentfriendly-internal": "1" };
    const response = await withAgentFriendly(handler)(createRequest(headers), params);
    expect(await response.text()).toBe("<h1>7 for known-agent</h1>");
  });
});
