import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getRateLimitKey, InMemoryRateLimiter } from "../../src/access/rate-limiter.js";
import { AgentFriendlyMiddleware } from "../../src/middleware.js";
import { agentRequest, browserRequest, makeContext } from "../support.js";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("InMemoryRateLimiter", () => {
  it("slides: capacity returns as each request leaves the window", () => {
    const limiter = new InMemoryRateLimiter(2, 60);
    expect(limiter.check("agent")).toBe(true);
    vi.advanceTimersByTime(30_000);
    expect(limiter.check("agent")).toBe(true);
    expect(limiter.check("agent")).toBe(false);
    expect(limiter.secondsUntilAllowed("agent")).toBe(30);

    vi.advanceTimersByTime(30_001);
    expect(limiter.secondsUntilAllowed("agent")).toBe(0);
    expect(limiter.check("agent")).toBe(true);
    expect(limiter.check("agent")).toBe(false);
  });

  it("does not extend the penalty for refused requests", () => {
    const limiter = new InMemoryRateLimiter(1, 60);
    limiter.check("agent");
    for (let attempt = 0; attempt < 50; attempt += 1) limiter.check("agent");
    vi.advanceTimersByTime(60_001);
    expect(limiter.check("agent")).toBe(true);
  });

  it("counts keys separately", () => {
    const limiter = new InMemoryRateLimiter(1);
    expect(limiter.check("first")).toBe(true);
    expect(limiter.check("second")).toBe(true);
    expect(limiter.getCount("first")).toBe(1);
    expect(limiter.getCount("unknown")).toBe(0);
  });

  it("forgets the least recently used key when it tracks too many", () => {
    const limiter = new InMemoryRateLimiter(1, 60, 2);
    limiter.check("first");
    limiter.check("second");
    limiter.check("first");
    limiter.check("third");
    expect(limiter.getCount("second")).toBe(0);
    expect(limiter.getCount("first")).toBe(1);
  });
});

describe("getRateLimitKey", () => {
  it("does not let an unverified agent spend the quota of the name it claims", () => {
    const realAgent = makeContext({ ip: "192.0.2.1" });
    const impostor = makeContext({ ip: "203.0.113.9" });
    expect(getRateLimitKey(realAgent)).not.toBe(getRateLimitKey(impostor));
  });

  it("follows a verified agent across addresses", () => {
    const verifiedIdentity = {
      method: "rfc9421" as const,
      operatorDomain: "agents.example",
      agentId: "https://agents.example/keys",
      scopes: [],
    };
    const first = makeContext({ ip: "192.0.2.1", verifiedIdentity });
    const second = makeContext({ ip: "192.0.2.2", verifiedIdentity });
    expect(getRateLimitKey(first)).toBe(getRateLimitKey(second));
    expect(getRateLimitKey(first, "ip")).not.toBe(getRateLimitKey(second, "ip"));
  });
});

describe("the 429 response", () => {
  it("tells the agent when to come back, and never affects people", async () => {
    const sdk = new AgentFriendlyMiddleware({
      access: { rateLimit: { maxRequests: 1, windowSeconds: 90 } },
    });
    await sdk.process(agentRequest("/a"));
    vi.advanceTimersByTime(20_000);
    const { earlyResponse } = await sdk.process(agentRequest("/b"));
    expect(earlyResponse?.status).toBe(429);
    expect(earlyResponse?.headers).toMatchObject({
      "Retry-After": "70",
      "Cache-Control": "no-store",
    });
    expect((await sdk.process(agentRequest("/a", { ip: "192.0.2.77" }))).earlyResponse).toBeNull();
    for (let visit = 0; visit < 5; visit += 1) {
      expect((await sdk.process(browserRequest("/a"))).earlyResponse).toBeNull();
    }
  });
});
