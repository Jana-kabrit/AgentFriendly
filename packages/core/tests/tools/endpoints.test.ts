/** Tool endpoints as an agent sees them. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AgentFriendlyMiddleware } from "../../src/middleware.js";
import { issueDelegationToken } from "../../src/multitenancy/token-issuer.js";
import { agentRequest, browserRequest } from "../support.js";

import type { AgentFriendlyConfig } from "../../src/types/config.js";
import type { ToolDefinition } from "../../src/types/tool-definition.js";

const SEARCH_TOOL: ToolDefinition = {
  tool: "searchProducts",
  description: "Search the catalog",
  schema: {
    type: "object",
    properties: {
      query: { type: "string", minLength: 1 },
      limit: { type: "integer", minimum: 1, maximum: 50 },
      category: { type: "string", enum: ["books", "software"] },
    },
    required: ["query"],
    additionalProperties: false,
  },
};

const siteHandler = vi.fn(() => new Response("site", { status: 418 }));

beforeEach(() => siteHandler.mockClear());
afterEach(() => vi.restoreAllMocks());

function createSdk(config: AgentFriendlyConfig = {}): AgentFriendlyMiddleware {
  const sdk = new AgentFriendlyMiddleware(config);
  sdk.registerTool<{ query: string }>(SEARCH_TOOL, ({ query }) => ({ results: [query] }));
  return sdk;
}

async function call(
  sdk: AgentFriendlyMiddleware,
  path: string,
  options: Parameters<typeof agentRequest>[1] = { body: {} },
): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await sdk.handle(agentRequest(path, options), siteHandler);
  const text = await response.text();
  return {
    status: response.status,
    body: (text.startsWith("{") ? JSON.parse(text) : { text }) as Record<string, unknown>,
  };
}

describe("calling a tool", () => {
  it("runs the handler and returns its result as JSON", async () => {
    const response = await createSdk().handle(
      agentRequest("/agent/tools/searchProducts", { body: { query: "laptop" } }),
      siteHandler,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ results: ["laptop"] });
    expect(siteHandler).not.toHaveBeenCalled();
  });

  it.each([
    ["a missing field", {}],
    ["a wrong type", { query: 5 }],
    ["a value out of range", { query: "x", limit: 1000 }],
    ["a value outside the enum", { query: "x", category: "cars" }],
    ["an unknown field", { query: "x", admin: true }],
  ])("rejects %s before the handler runs", async (_label, body) => {
    const handler = vi.fn();
    const sdk = new AgentFriendlyMiddleware();
    sdk.registerTool(SEARCH_TOOL, handler);
    const result = await call(sdk, "/agent/tools/searchProducts", { body });
    expect(result.status).toBe(400);
    expect(result.body["error"]).toContain("Invalid input");
    expect(handler).not.toHaveBeenCalled();
  });

  it.each([["[1,2]"], ['"text"'], ["{broken"], ["null"]])("rejects the body %s", async (body) => {
    const request = { ...agentRequest("/agent/tools/searchProducts", { method: "POST" }), body };
    const response = await createSdk().handle(request, siteHandler);
    expect(response.status).toBe(400);
  });

  it("rejects oversized bodies, by header and by actual size", async () => {
    const request = agentRequest("/agent/tools/searchProducts", { method: "POST" });
    const declared = { ...request, headers: { ...request.headers, "content-length": "99999999" } };
    const actual = { ...request, body: `{"query":"${"x".repeat(1_000_001)}"}` };
    expect((await createSdk().handle(declared, siteHandler)).status).toBe(413);
    expect((await createSdk().handle(actual, siteHandler)).status).toBe(413);
  });

  it("does not reveal why a handler failed", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const sdk = new AgentFriendlyMiddleware();
    sdk.registerTool({ tool: "broken", description: "" }, () => {
      throw new Error("password=hunter2 at db.internal");
    });
    const result = await call(sdk, "/agent/tools/broken");
    expect(result).toEqual({ status: 500, body: { error: "The tool failed." } });
    expect(log).toHaveBeenCalledOnce();
  });

  it("answers 404 for unknown tools, and leaves other paths and methods to the site", async () => {
    const sdk = createSdk();
    expect((await call(sdk, "/agent/tools/nope")).status).toBe(404);
    for (const [path, method] of [
      ["/agent/tools/searchProducts", "GET"],
      ["/agent/tools", "POST"],
      ["/agent/tools/searchProducts/extra", "POST"],
      ["/agent/other/x", "POST"],
      ["/agents/tools/searchProducts", "POST"],
      ["/agent", "GET"],
    ] as const) {
      expect((await call(sdk, path, { method })).status, `${method} ${path}`).toBe(418);
    }
  });

  it("can be moved and switched off", async () => {
    const moved = createSdk({ tools: { basePath: "/ai/" } });
    expect((await call(moved, "/ai/tools/searchProducts", { body: { query: "x" } })).status).toBe(
      200,
    );
    expect((await call(moved, "/agent/tools/searchProducts")).status).toBe(418);
    const disabled = createSdk({ tools: { enabled: false } });
    expect((await call(disabled, "/agent/tools/searchProducts")).status).toBe(418);
  });
});

describe("who may call a tool", () => {
  it("refuses people and unknown clients by default", async () => {
    const sdk = createSdk();
    const url = "/agent/tools/searchProducts";
    const person = { ...browserRequest(url), method: "POST", body: '{"query":"x"}' };
    expect((await sdk.handle(person, siteHandler)).status).toBe(403);
    const headers = { "user-agent": "curl/8.4.0" };
    expect((await call(sdk, url, { body: { query: "x" }, headers })).status).toBe(403);
  });

  it("keeps access rules and rate limits in force", async () => {
    const denied = createSdk({ access: { deny: ["/agent/**"] } });
    const body = { query: "x" };
    expect((await call(denied, "/agent/tools/searchProducts", { body })).status).toBe(403);

    const limited = createSdk({
      minAgentTier: "verified-agent",
      access: { rateLimit: { maxRequests: 1 } },
    });
    expect((await call(limited, "/agent/tools/searchProducts", { body })).status).toBe(200);
    expect((await call(limited, "/agent/tools/searchProducts", { body })).status).toBe(429);
  });

  it("enforces a higher minimum tier", async () => {
    const sdk = new AgentFriendlyMiddleware();
    sdk.registerTool({ tool: "wipe", description: "", minTier: "verified-agent" }, () => "done");
    const result = await call(sdk, "/agent/tools/wipe");
    expect(result.status).toBe(403);
    expect(result.body["error"]).toContain("verified-agent");
  });
});

describe("tools for a tenant", () => {
  const multiTenancy = { enabled: true, tokenSecret: "a-secret-that-is-at-least-32-bytes" };
  const PROFILE_TOOL: ToolDefinition = {
    tool: "getProfile",
    description: "",
    tenantScoped: true,
    piiFields: ["user.email", "user.phone"],
  };

  function createTenantSdk(): AgentFriendlyMiddleware {
    const sdk = new AgentFriendlyMiddleware({ multiTenancy });
    sdk.registerTool(PROFILE_TOOL, (_input, { tenantContext }) => ({
      user: { id: tenantContext?.userId, email: "jane@corp.example", phone: "none" },
    }));
    return sdk;
  }

  it("need a delegation token", async () => {
    expect((await call(createTenantSdk(), "/agent/tools/getProfile")).status).toBe(403);
  });

  it("receive the tenant, and mask declared fields unless a scope reveals them", async () => {
    const { token } = await issueDelegationToken("user-1", "org-1", ["reveal:user.email"], {
      ...multiTenancy,
    });
    const headers = { "x-agent-session": token, "user-agent": "my-assistant/1.0" };
    const result = await call(createTenantSdk(), "/agent/tools/getProfile", { body: {}, headers });
    expect(result.body).toEqual({
      user: { id: "user-1", email: "jane@corp.example", phone: "[REDACTED]" },
    });
  });
});

describe("versions", () => {
  function createVersionedSdk(): AgentFriendlyMiddleware {
    const sdk = new AgentFriendlyMiddleware();
    for (const version of ["2.0.0", "1.10.0", "1.9.0"]) {
      sdk.registerTool({ ...SEARCH_TOOL, version }, () => ({ version }));
    }
    return sdk;
  }

  it.each([
    ["", "2.0.0"],
    ["?version=1", "1.10.0"],
    ["?version=1.9.0", "1.9.0"],
  ])("%s selects %s", async (query, version) => {
    const url = `/agent/tools/searchProducts${query}`;
    const result = await call(createVersionedSdk(), url, { body: { query: "x" } });
    expect(result.body).toEqual({ version });
  });

  it("that do not exist answer 404", async () => {
    const result = await call(createVersionedSdk(), "/agent/tools/searchProducts?version=3");
    expect(result.status).toBe(404);
  });
});

describe("masking and payment", () => {
  it("masks tool results when the privacy layer is on", async () => {
    const sdk = new AgentFriendlyMiddleware({ privacy: { enabled: true } });
    sdk.registerTool({ tool: "contact", description: "" }, () => ({ mail: "jane@corp.example" }));
    expect((await call(sdk, "/agent/tools/contact")).body).toEqual({ mail: "[EMAIL]" });
  });

  it("asks for payment before running a priced tool", async () => {
    const handler = vi.fn(() => "result");
    const sdk = new AgentFriendlyMiddleware({
      monetization: {
        enabled: true,
        walletAddress: "0xabc",
        facilitator: { url: "https://facilitator.example" },
      },
    });
    const pricing = { model: "per-request", amount: 0.25 } as const;
    sdk.registerTool({ tool: "analyze", description: "Analysis", pricing }, handler);
    const response = await sdk.handle(
      agentRequest("/agent/tools/analyze", { body: {} }),
      siteHandler,
    );
    expect(response.status).toBe(402);
    const terms = JSON.parse(atob(response.headers.get("payment-required") ?? "")) as {
      accepts: Array<{ amount: string }>;
    };
    expect(terms.accepts[0]?.amount).toBe("250000");
    expect(handler).not.toHaveBeenCalled();
  });

  it("rejects a price without an amount when the tool is registered", () => {
    const pricing = { model: "per-request" } as const;
    expect(() =>
      new AgentFriendlyMiddleware().registerTool({ tool: "x", description: "", pricing }, vi.fn()),
    ).toThrow("Invalid price");
  });
});

describe("tasks", () => {
  function createTaskSdk(
    handler: () => unknown,
    tools: AgentFriendlyConfig["tools"] = {},
  ): AgentFriendlyMiddleware {
    const sdk = new AgentFriendlyMiddleware({ tools });
    sdk.registerTask({
      name: "report",
      description: "",
      schema: { type: "object", properties: { month: { type: "integer" } }, required: ["month"] },
      handler,
    });
    return sdk;
  }

  it("start in the background and can be polled", async () => {
    let finish = (_value: unknown): void => {};
    const sdk = createTaskSdk(() => new Promise((resolve) => (finish = resolve)));
    const started = await call(sdk, "/agent/tasks/report", { body: { month: 2 } });
    expect(started.status).toBe(202);
    expect(started.body).toMatchObject({ status: "running", task: "report" });

    const pollUrl = String(started.body["pollUrl"]);
    expect((await call(sdk, pollUrl, {})).body["status"]).toBe("running");
    finish({ rows: 3 });
    await vi.waitFor(async () => {
      expect((await call(sdk, pollUrl, {})).body).toMatchObject({
        status: "completed",
        result: { rows: 3 },
      });
    });
  });

  it("validate their input", async () => {
    expect((await call(createTaskSdk(vi.fn()), "/agent/tasks/report")).status).toBe(400);
  });

  it("report failure without details, and time out", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const failing = createTaskSdk(() => {
      throw new Error("db.internal unreachable");
    });
    const slow = createTaskSdk(() => new Promise(() => {}), { taskTimeoutMs: 20 });
    for (const [sdk, error] of [
      [failing, "The task failed."],
      [slow, "The task did not finish within 0.02 seconds."],
    ] as const) {
      const { body } = await call(sdk, "/agent/tasks/report", { body: { month: 1 } });
      await vi.waitFor(async () => {
        const result = await call(sdk, String(body["pollUrl"]), {});
        expect(result.body).toMatchObject({ status: "failed", error, result: null });
      });
    }
  });

  it("are only visible to the tenant that started them", async () => {
    const multiTenancy = { enabled: true, tokenSecret: "a-secret-that-is-at-least-32-bytes" };
    const sdk = new AgentFriendlyMiddleware({ multiTenancy });
    sdk.registerTask({ name: "export", description: "", handler: () => "private data" });
    const headersFor = async (userId: string): Promise<Record<string, string>> => ({
      "x-agent-session": (await issueDelegationToken(userId, "org", [], multiTenancy)).token,
    });
    const owner = await headersFor("user-1");
    const { body } = await call(sdk, "/agent/tasks/export", { body: {}, headers: owner });
    const pollUrl = String(body["pollUrl"]);
    expect((await call(sdk, pollUrl, { headers: owner })).status).toBe(200);
    expect((await call(sdk, pollUrl, { headers: await headersFor("user-2") })).status).toBe(404);
    expect((await call(sdk, pollUrl, {})).status).toBe(404);
  });

  it("are forgotten after the retention time", async () => {
    const sdk = createTaskSdk(() => "done", { resultRetentionSeconds: 0 });
    const { body } = await call(sdk, "/agent/tasks/report", { body: { month: 1 } });
    await vi.waitFor(async () => {
      expect((await call(sdk, String(body["pollUrl"]), {})).status).toBe(404);
    });
  });

  it("are refused once too many are running", async () => {
    const sdk = createTaskSdk(() => new Promise(() => {}), { taskTimeoutMs: 1000 });
    for (let started = 0; started < 1000; started += 1) {
      await sdk.process(agentRequest("/agent/tasks/report", { body: { month: 1 } }));
    }
    const result = await call(sdk, "/agent/tasks/report", { body: { month: 1 } });
    expect(result.status).toBe(503);
  });

  it("make room for new ones when they have finished", async () => {
    const sdk = createTaskSdk(() => "done");
    const pollUrls: string[] = [];
    for (let started = 0; started < 1001; started += 1) {
      const { status, body } = await call(sdk, "/agent/tasks/report", { body: { month: 1 } });
      expect(status).toBe(202);
      pollUrls.push(String(body["pollUrl"]));
    }
    expect((await call(sdk, pollUrls[0] ?? "", {})).status).toBe(404);
    expect((await call(sdk, pollUrls[1] ?? "", {})).status).toBe(200);
  });
});

describe("converse", () => {
  it("answers questions if the site has a handler", async () => {
    const handler = vi.fn(async (question: string) => ({ answer: `You asked: ${question}` }));
    const sdk = new AgentFriendlyMiddleware({ discovery: { converseEndpoint: { handler } } });
    const body = { question: "Opening hours?", context: { city: "Berlin" } };
    const result = await call(sdk, "/agent/converse", { body });
    expect(result.body).toEqual({ answer: "You asked: Opening hours?" });
    expect(handler).toHaveBeenCalledWith("Opening hours?", { city: "Berlin" });
    expect((await call(sdk, "/agent/converse", { body: {} })).status).toBe(400);
  });

  it("is left to the site otherwise", async () => {
    expect((await call(createSdk(), "/agent/converse")).status).toBe(418);
  });
});
