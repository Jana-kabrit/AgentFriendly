import { Hono } from "hono";
import { cors } from "hono/cors";
import { describe, expect, it, vi } from "vitest";

import {
  AgentFriendlyMiddleware,
  createAgentFriendlyMiddleware,
  getAgentContext,
} from "../src/index.js";

import type { AgentFriendlyConfig } from "../src/index.js";

const AGENT = { headers: { "user-agent": "GPTBot/1.0" } };
const BROWSER = {
  headers: {
    "user-agent":
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/143.0.0.0 Safari/537.36",
    accept: "text/html",
    "accept-language": "en",
  },
};
const PAGE = "<html><body><h1>Docs</h1></body></html>";

function createApp(config: AgentFriendlyConfig | AgentFriendlyMiddleware = {}): Hono {
  const app = new Hono();
  app.use("*", cors());
  app.use("*", createAgentFriendlyMiddleware(config));
  app.get("/docs", (context) => {
    context.header("set-cookie", "a=1", { append: true });
    context.header("set-cookie", "b=2", { append: true });
    context.header("etag", '"1"');
    return context.html(PAGE);
  });
  app.post("/echo", async (context) =>
    context.json({ received: await context.req.json(), tier: getAgentContext(context)?.tier }),
  );
  app.get("/broken", () => {
    throw new Error("broken route");
  });
  app.onError((error, context) => context.text(error.message, 500));
  return app;
}

describe("route handlers", () => {
  it("serve agents markdown with cookies, but without headers of the old body", async () => {
    const response = await createApp().request("/docs", AGENT);
    expect(await response.text()).toBe("# Docs\n");
    expect(response.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    expect(response.headers.getSetCookie()).toEqual(["a=1", "b=2"]);
    expect(response.headers.has("etag")).toBe(false);
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
  });

  it("serve people the original page", async () => {
    const response = await createApp().request("/docs", BROWSER);
    expect(await response.text()).toBe(PAGE);
    expect(response.headers.get("etag")).toBe('"1"');
  });

  it("can read the body and the agent context", async () => {
    const init = { ...AGENT, method: "POST", body: '{"q":1}' };
    const response = await createApp().request("/echo", init);
    expect(await response.json()).toEqual({ received: { q: 1 }, tier: "known-agent" });
  });

  it("have their errors handled by the application", async () => {
    const response = await createApp().request("/broken", AGENT);
    expect(response.status).toBe(500);
    expect(await response.text()).toBe("broken route");
  });

  it("find no context when the middleware did not run", async () => {
    const app = new Hono().get("/", (context) => context.json(getAgentContext(context)));
    expect(await (await app.request("/")).json()).toBeNull();
  });
});

describe("requests the SDK answers itself", () => {
  it("keep their own headers and those of outer middleware", async () => {
    const app = createApp({ access: { deny: ["/docs"] } });
    const denied = await app.request("/docs", AGENT);
    expect(denied.status).toBe(403);
    expect(denied.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    expect(denied.headers.get("cache-control")).toBe("no-store");
    expect(denied.headers.get("access-control-allow-origin")).toBe("*");

    const llmsTxt = await app.request("https://shop.example/llms.txt");
    expect(llmsTxt.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    expect(await llmsTxt.text()).toContain("https://shop.example/");
  });

  it("include tool calls whose body other middleware has already read", async () => {
    const agentFriendly = new AgentFriendlyMiddleware();
    agentFriendly.registerTool({ tool: "echo", description: "" }, (input) => input);
    const app = new Hono();
    app.use("*", async (context, next) => {
      await context.req.json();
      await next();
    });
    app.use("*", createAgentFriendlyMiddleware(agentFriendly));
    const init = { ...AGENT, method: "POST", body: '{"q":1}' };
    expect(await (await app.request("/agent/tools/echo", init)).json()).toEqual({ q: 1 });
  });

  it("include tools of an instance", async () => {
    const agentFriendly = new AgentFriendlyMiddleware();
    agentFriendly.registerTool({ tool: "ping", description: "" }, () => "pong");
    const response = await createApp(agentFriendly).request("/agent/tools/ping", {
      ...AGENT,
      method: "POST",
    });
    expect(await response.json()).toBe("pong");
  });
});

describe("on Workers", () => {
  it("writes analytics before the isolate stops", async () => {
    const writeBatch = vi.fn(async () => {});
    const pending: Array<Promise<unknown>> = [];
    const executionContext = {
      waitUntil: (promise: Promise<unknown>) => void pending.push(promise),
      passThroughOnException: () => {},
      props: {},
    };
    const app = createApp({ analytics: { adapter: { writeBatch } } });
    await app.fetch(new Request("https://shop.example/docs", AGENT), {}, executionContext);
    await Promise.all(pending);
    expect(writeBatch).toHaveBeenCalledOnce();
  });
});
