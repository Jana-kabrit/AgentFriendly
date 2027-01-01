import { createServer } from "node:http";

import { createApp, eventHandler, readBody, toNodeListener } from "h3";
import { afterEach, describe, expect, it } from "vitest";

import { AgentFriendlyMiddleware, createH3Middleware, getAgentContext } from "../src/server.js";

import type { AgentFriendlyConfig } from "../src/server.js";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";

const PAGE = "<html><body><h1>Docs</h1></body></html>";
const AGENT = { "user-agent": "GPTBot/1.0" };

let server: Server | undefined;
afterEach(() => server?.close());

async function serve(config: AgentFriendlyConfig | AgentFriendlyMiddleware = {}): Promise<string> {
  const app = createApp();
  app.use(createH3Middleware(config));
  app.use(
    "/api/echo",
    eventHandler(async (event) => ({
      received: await readBody<unknown>(event),
      tier: getAgentContext(event)?.tier,
      email: "a@b.io",
    })),
  );
  app.use(eventHandler(() => PAGE));
  server = createServer(toNodeListener(app));
  await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

describe("createH3Middleware", () => {
  it("converts pages that handlers return as strings", async () => {
    const url = await serve();
    const forAgent = await fetch(`${url}/docs`, { headers: AGENT });
    expect(await forAgent.text()).toBe("# Docs\n");
    const headers = { "accept-language": "en", "user-agent": "Mozilla/5.0 (X11) Gecko/20100101" };
    expect(await (await fetch(`${url}/docs`, { headers })).text()).toBe(PAGE);
  });

  it("masks API responses and provides the context", async () => {
    const url = await serve({ privacy: { enabled: true } });
    const response = await fetch(`${url}/api/echo`, {
      method: "POST",
      headers: { ...AGENT, "content-type": "application/json" },
      body: '{"q":1}',
    });
    expect(await response.json()).toEqual({
      received: { q: 1 },
      tier: "known-agent",
      email: "[EMAIL]",
    });
  });

  it("answers refusals and tool calls itself", async () => {
    const agentFriendly = new AgentFriendlyMiddleware({ access: { deny: ["/admin/**"] } });
    agentFriendly.registerTool({ tool: "ping", description: "" }, () => "pong");
    const url = await serve(agentFriendly);
    const denied = await fetch(`${url}/admin/users`, { headers: AGENT });
    expect(denied.status).toBe(403);
    expect(await denied.text()).not.toContain("Docs");
    const tool = await fetch(`${url}/agent/tools/ping`, { method: "POST", headers: AGENT });
    expect(await tool.json()).toBe("pong");
  });
});
