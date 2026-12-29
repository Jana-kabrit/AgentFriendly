/**
 * Requests without a network connection, which Nitro uses for `$fetch`, prerendering and
 * serverless platforms. The application is assembled like Nitro does it.
 */
import { createApp, eventHandler, fetchWithEvent, readBody, setCookie, toNodeListener } from "h3";
import { fetchNodeRequestHandler } from "node-mock-http";
import { describe, expect, it, vi } from "vitest";

import { AgentFriendlyMiddleware, createH3Middleware, getAgentContext } from "../src/server.js";

import type { AgentFriendlyConfig } from "../src/server.js";
import type { H3Event } from "h3";

const AGENT = { "user-agent": "GPTBot/1.0", host: "shop.example" };
const PERSON = {
  "user-agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/143.0.0.0 Safari/537.36",
  host: "shop.example",
  accept: "text/html",
  "accept-language": "en",
};
const CONFIG: AgentFriendlyConfig = {
  access: { deny: ["/api/internal/**"] },
  privacy: { enabled: true },
};

type LocalFetch = (path: string, init?: Record<string, unknown>) => Promise<Response>;

function createSite(config: AgentFriendlyConfig | AgentFriendlyMiddleware = CONFIG): {
  request: LocalFetch;
  pending: Array<Promise<unknown>>;
} {
  const pending: Array<Promise<unknown>> = [];
  const app = createApp({
    onRequest(event) {
      const additions = {
        fetch: (path: string, init: RequestInit) =>
          fetchWithEvent(event, path, init, { fetch: request as typeof fetch }),
        waitUntil: (promise: Promise<unknown>) => void pending.push(promise),
      };
      Object.assign(event, additions);
    },
  });
  const nodeHandler = toNodeListener(app);
  const request: LocalFetch = (path, init = {}) => fetchNodeRequestHandler(nodeHandler, path, init);

  app.use(eventHandler((event) => setCookie(event, "session", "1")));
  app.use(createH3Middleware(config));
  app.use(
    "/api/contact",
    eventHandler((event) => ({ mail: "a@b.io", tier: getAgentContext(event)?.tier ?? null })),
  );
  app.use(
    "/api/internal/stock",
    eventHandler(() => ({ stock: 7 })),
  );
  app.use(
    "/api/echo",
    eventHandler(async (event) => ({ received: await readBody(event) })),
  );
  app.use(
    "/page",
    eventHandler(async (event) => {
      const { fetch } = event as H3Event & { fetch: LocalFetch };
      const contact = (await (await request("/api/contact")).json()) as { mail: string };
      const stock = (await (await fetch("/api/internal/stock")).json()) as { stock: number };
      const { tier } = (await (await fetch("/api/contact")).json()) as { tier: string };
      return `<main><h1>Page</h1><p>${contact.mail}, ${stock.stock}, ${tier}</p></main>`;
    }),
  );
  return { request, pending };
}

describe("requests of the application to itself", () => {
  it("receive all data, whoever has asked for the page", async () => {
    const { request } = createSite();
    const forPerson = await request("/page", { headers: PERSON });
    expect(await forPerson.text()).toContain("<p>a@b.io, 7, human</p>");
    const forAgent = await request("/page", { headers: AGENT });
    expect(await forAgent.text()).toBe("# Page\n\n[EMAIL], 7, known-agent\n");
  });

  it("have no agent context if they do not pass it on", async () => {
    const { request } = createSite();
    expect(await (await request("/api/contact")).json()).toEqual({ mail: "a@b.io", tier: null });
  });

  it("prerender complete pages", async () => {
    const page = await createSite().request("/page", { headers: { "x-nitro-prerender": "/page" } });
    expect(await page.text()).toContain("<h1>Page</h1><p>a@b.io, 7,");
  });
});

describe("platforms that emulate every request", () => {
  it("serve agents markdown, with each cookie once", async () => {
    const response = await createSite().request("/page", { headers: AGENT });
    expect(response.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    expect(response.headers.get("cache-control")).toBe("private");
    expect(response.headers.getSetCookie()).toEqual(["session=1; Path=/"]);
  });

  it("serve people the original page, which varies by format", async () => {
    const response = await createSite().request("/page", { headers: PERSON });
    expect(response.headers.get("content-type")).toBe("text/html");
    expect(response.headers.get("vary")).toBe("Accept");
  });

  it("pass on the body of a request and mask the answer", async () => {
    const response = await createSite().request("/api/echo", {
      method: "POST",
      headers: { ...AGENT, "content-type": "application/json" },
      body: '{"mail":"a@b.io"}',
    });
    expect(await response.json()).toEqual({ received: { mail: "[EMAIL]" } });
  });

  it("recognize a client that does not send a User-Agent", async () => {
    const headers = { host: "shop.example", "x-forwarded-for": "203.0.113.7" };
    const { request } = createSite();
    expect((await request("/llms.txt", { headers })).status).toBe(200);
    expect((await request("/api/internal/stock", { headers })).status).toBe(403);
  });

  it("keep the status of the page", async () => {
    expect((await createSite().request("/missing", { headers: AGENT })).status).toBe(404);
  });

  it("refuse agents and answer tool calls", async () => {
    const agentFriendly = new AgentFriendlyMiddleware(CONFIG);
    agentFriendly.registerTool({ tool: "echo", description: "" }, (input) => input);
    const { request } = createSite(agentFriendly);
    expect((await request("/api/internal/stock", { headers: AGENT })).status).toBe(403);
    const init = { method: "POST", headers: AGENT, body: '{"question":1}' };
    expect(await (await request("/agent/tools/echo", init)).json()).toEqual({ question: 1 });
  });

  it.each([
    ["a page for a person", "/page", PERSON],
    ["a page for an agent", "/page", AGENT],
    ["a refusal", "/api/internal/stock", AGENT],
  ])("write analytics before the function stops: %s", async (_label, path, headers) => {
    const writeBatch = vi.fn(async (_events: readonly unknown[]) => {});
    const { request, pending } = createSite({ ...CONFIG, analytics: { adapter: { writeBatch } } });
    await request(path, { headers });
    await Promise.all(pending);
    expect(writeBatch.mock.calls.flatMap(([events]) => events)).toHaveLength(1);
  });
});
