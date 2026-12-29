import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";

import { detectLlmReferral } from "../../src/analytics/collector.js";
import { AgentFriendlyMiddleware } from "../../src/middleware.js";
import { agentRequest, browserRequest, htmlResponse } from "../support.js";

import type { AnalyticsEvent } from "../../src/types/analytics-event.js";
import type { AgentFriendlyConfig } from "../../src/types/config.js";

describe("detectLlmReferral", () => {
  it("detects perplexity.ai as LLM referral", () => {
    const result = detectLlmReferral("https://www.perplexity.ai/search?q=best+monitoring+tools");
    expect(result).toBe("perplexity.ai");
  });

  it("detects claude.ai as LLM referral", () => {
    const result = detectLlmReferral("https://claude.ai/chat/abc123");
    expect(result).toBe("claude.ai");
  });

  it("detects chat.openai.com as LLM referral", () => {
    const result = detectLlmReferral("https://chat.openai.com/c/abc123");
    expect(result).toBe("chat.openai.com");
  });

  it("returns null for Google referrer", () => {
    const result = detectLlmReferral("https://www.google.com/search?q=test");
    expect(result).toBeNull();
  });

  it("returns null for undefined referrer", () => {
    const result = detectLlmReferral(undefined);
    expect(result).toBeNull();
  });

  it("returns null for direct navigation (empty string)", () => {
    const result = detectLlmReferral("");
    expect(result).toBeNull();
  });

  it("returns null for malformed URLs", () => {
    const result = detectLlmReferral("not-a-url");
    expect(result).toBeNull();
  });

  it("handles www prefix correctly", () => {
    // www.perplexity.ai should still match
    const result = detectLlmReferral("https://www.perplexity.ai/search");
    expect(result).toBe("perplexity.ai");
  });
});

describe("events of a request", () => {
  const writeBatch = vi.fn<(events: readonly AnalyticsEvent[]) => Promise<void>>();
  const recordedEvents = (): AnalyticsEvent[] =>
    writeBatch.mock.calls.flatMap(([events]) => events);

  beforeEach(() => {
    writeBatch.mockReset();
    writeBatch.mockResolvedValue();
  });
  afterEach(() => vi.restoreAllMocks());

  function createSdk(config: AgentFriendlyConfig = {}): AgentFriendlyMiddleware {
    return new AgentFriendlyMiddleware({ ...config, analytics: { adapter: { writeBatch } } });
  }

  it("describe a page view with its markdown tokens", async () => {
    const sdk = createSdk();
    await sdk.handle(agentRequest("/docs"), () => htmlResponse("<h1>Docs</h1>"));
    await sdk.flush();
    expect(recordedEvents()).toEqual([
      expect.objectContaining({
        type: "page-view",
        tier: "known-agent",
        agentName: "GPTBot",
        agentOperator: "OpenAI",
        path: "/docs",
        statusCode: 200,
        markdownTokens: expect.any(Number) as number,
        responseTimeMs: expect.any(Number) as number,
      }),
    ]);
  });

  it("recognise people sent by an AI product", async () => {
    const sdk = createSdk();
    const referer = "https://chatgpt.com/";
    await sdk.handle(browserRequest("/docs", { referer }), () => new Response("ok"));
    await sdk.handle(browserRequest("/docs"), () => new Response("ok"));
    await sdk.flush();
    expect(recordedEvents().map(({ type }) => type)).toEqual(["llm-referral", "page-view"]);
  });

  it("record refusals and tool calls", async () => {
    const sdk = createSdk({ access: { deny: ["/admin"], rateLimit: { maxRequests: 1 } } });
    sdk.registerTool({ tool: "ping", description: "" }, () => "pong");
    await sdk.process(agentRequest("/admin"));
    await sdk.process(agentRequest("/agent/tools/ping", { body: {} }));
    await sdk.process(agentRequest("/docs"));
    await sdk.flush();
    expect(recordedEvents().map(({ type, statusCode }) => [type, statusCode])).toEqual([
      ["access-denied", 403],
      ["tool-call", 200],
      ["rate-limited", 429],
    ]);
  });

  it("are written when the batch is full, and after the flush interval", async () => {
    vi.useFakeTimers();
    const sdk = new AgentFriendlyMiddleware({
      analytics: { adapter: { writeBatch }, batchSize: 2, flushIntervalMs: 1000 },
    });
    const visit = (): Promise<Response> => sdk.handle(agentRequest("/a"), () => new Response("ok"));
    await visit();
    expect(writeBatch).not.toHaveBeenCalled();
    await visit();
    expect(writeBatch).toHaveBeenCalledTimes(1);
    await visit();
    await vi.advanceTimersByTimeAsync(1000);
    expect(writeBatch).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  it("never break the site when they cannot be written", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    writeBatch.mockRejectedValue(new Error("database is down"));
    const sdk = createSdk();
    const response = await sdk.handle(agentRequest("/a"), () => new Response("ok"));
    await expect(sdk.close()).resolves.toBeUndefined();
    expect(response.status).toBe(200);
  });
});

describe("WebhookAnalyticsAdapter", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("posts batches with the configured headers", async () => {
    const send = vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", send);
    const sdk = new AgentFriendlyMiddleware({
      analytics: { webhookUrl: "https://collect.example", webhookHeaders: { "x-key": "1" } },
    });
    await sdk.handle(agentRequest("/a"), () => new Response("ok"));
    await sdk.close();
    const [url, init] = send.mock.calls[0] ?? [];
    expect(url).toBe("https://collect.example");
    expect(init?.headers).toMatchObject({ "x-key": "1" });
    expect(JSON.parse(String(init?.body))).toMatchObject({ events: [{ type: "page-view" }] });
  });
});
