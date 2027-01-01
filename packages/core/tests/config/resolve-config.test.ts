import { describe, expect, it, vi } from "vitest";

import { resolveConfig } from "../../src/config.js";
import { AgentFriendlyMiddleware } from "../../src/middleware.js";
import { agentRequest, browserRequest } from "../support.js";

import type { AgentFriendlyConfig } from "../../src/types/config.js";

describe("defaults", () => {
  it("are complete and turn on nothing that needs a decision", () => {
    expect(resolveConfig()).toMatchObject({
      debug: false,
      detection: { proactiveMarkdown: "known", headerHeuristics: true },
      content: { markdown: true, signals: { "ai-train": false, "ai-input": true, search: true } },
      privacy: { enabled: false },
      monetization: { enabled: false },
      multiTenancy: { enabled: false },
    });
  });

  it("survive partial sections and explicit undefined", () => {
    const config = {
      content: { signals: { "ai-train": true }, markdown: undefined },
    } as unknown as AgentFriendlyConfig;
    expect(resolveConfig(config).content).toMatchObject({
      markdown: true,
      signals: { "ai-train": true, "ai-input": true },
    });
  });

  it("keep an explicit false", () => {
    const config = resolveConfig({
      detection: { proactiveMarkdown: false, headerHeuristics: false },
    });
    expect(config.detection).toMatchObject({ proactiveMarkdown: false, headerHeuristics: false });
  });
});

describe("a configuration that cannot work is refused at startup", () => {
  const facilitator = { url: "https://facilitator.example" };
  it.each<[string, AgentFriendlyConfig]>([
    ["tokenSecret", { multiTenancy: { enabled: true } }],
    ["tokenSecret", { multiTenancy: { enabled: true, tokenSecret: "short" } }],
    ["walletAddress", { monetization: { enabled: true, facilitator } }],
    ["facilitator", { monetization: { enabled: true, walletAddress: "0x1" } }],
    [
      "Invalid price",
      {
        monetization: {
          enabled: true,
          walletAddress: "0x1",
          facilitator,
          routes: { "/a": { price: "free" } },
        },
      },
    ],
    ["maxRequests", { access: { rateLimit: { maxRequests: 0 } } }],
    ["windowSeconds", { access: { rateLimit: { maxRequests: 1, windowSeconds: 0 } } }],
    [
      "trustedSignatureAgents",
      { detection: { trustedSignatureAgents: ["http://insecure.example"] } },
    ],
    ["trustedSignatureAgents", { detection: { trustedSignatureAgents: ["not a host"] } }],
    ["siteUrl", { discovery: { siteUrl: "shop.example" } }],
  ])("%s", (message, config) => {
    expect(() => new AgentFriendlyMiddleware(config)).toThrow(message);
  });

  it("unless the layer is switched off", () => {
    expect(() => resolveConfig({ monetization: { enabled: false } })).not.toThrow();
  });
});

describe("minAgentTier", () => {
  const access = { deny: ["/admin/**"] };
  const curl = agentRequest("/admin/users", { headers: { "user-agent": "curl/8.4.0" } });

  it("applies rules to unknown clients by default", async () => {
    const { earlyResponse } = await new AgentFriendlyMiddleware({ access }).process(curl);
    expect(earlyResponse?.status).toBe(403);
  });

  it("can limit rules to known agents", async () => {
    const sdk = new AgentFriendlyMiddleware({ access, minAgentTier: "known-agent" });
    expect((await sdk.process(curl)).earlyResponse).toBeNull();
    expect((await sdk.process(agentRequest("/admin/users"))).earlyResponse?.status).toBe(403);
  });
});

describe("AgentFriendlyMiddleware.from", () => {
  it("accepts a configuration or an instance", () => {
    const sdk = new AgentFriendlyMiddleware();
    expect(AgentFriendlyMiddleware.from(sdk)).toBe(sdk);
    expect(AgentFriendlyMiddleware.from({ debug: true }).config.debug).toBe(true);
    expect(AgentFriendlyMiddleware.from().config.debug).toBe(false);
  });
});

describe("custom agents", () => {
  it("are recognised by prefix", async () => {
    const sdk = new AgentFriendlyMiddleware({ detection: { customAgents: ["acme-bot/"] } });
    const headers = { "user-agent": "acme-bot/2.0" };
    const { context } = await sdk.process(agentRequest("/", { headers }));
    expect(context).toMatchObject({
      tier: "known-agent",
      matchedAgent: { agentName: "acme-bot/" },
    });
  });
});

describe("detection switches", () => {
  it("headerHeuristics: false treats unknown clients like people", async () => {
    const sdk = new AgentFriendlyMiddleware({ detection: { headerHeuristics: false } });
    const headers = { "user-agent": "my-mobile-app/1.0" };
    expect((await sdk.process(agentRequest("/", { headers }))).context.tier).toBe("human");
  });

  it("agentJsonAcceptHeader: false ignores the agent manifest type", async () => {
    const request = browserRequest("/", { accept: "application/agent+json" });
    const tierWith = async (agentJsonAcceptHeader: boolean): Promise<string> =>
      (await new AgentFriendlyMiddleware({ detection: { agentJsonAcceptHeader } }).process(request))
        .context.tier;
    expect(await tierWith(true)).toBe("suspected-agent");
    expect(await tierWith(false)).toBe("human");
  });
});

it("has no side effects on import or construction that would break a Worker", () => {
  const timer = vi.spyOn(globalThis, "setTimeout");
  new AgentFriendlyMiddleware({ analytics: { webhookUrl: "https://analytics.example" } });
  expect(timer).not.toHaveBeenCalled();
  timer.mockRestore();
});
