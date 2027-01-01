/** Payment decisions with a scripted facilitator. See x402-interop.test.ts for real signatures. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AgentFriendlyMiddleware } from "../../src/middleware.js";
import {
  findMatchingPricing,
  parsePrice,
  isExemptFromPayment,
} from "../../src/monetization/pricing.js";
import { agentRequest, browserRequest, htmlResponse, makeContext } from "../support.js";

import type { MonetizationConfig } from "../../src/types/config.js";

const WALLET = "0x209693Bc6afc0C5328bA36FaF03C514EF312287C";
const FACILITATOR_URL = "https://facilitator.example";
const REPORT = "<html><body><h1>Report</h1></body></html>";

const facilitator = vi.fn<(endpoint: string, body: Record<string, unknown> | null) => unknown>();

beforeEach(() => {
  facilitator.mockReset();
  facilitator.mockImplementation((endpoint) =>
    endpoint === "verify"
      ? { isValid: true, payer: "0xpayer" }
      : { success: true, transaction: "0xabc", network: "eip155:8453", payer: "0xpayer" },
  );
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const endpoint = url.slice(FACILITATOR_URL.length + 1);
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    const answer = facilitator(endpoint, body);
    return answer instanceof Response ? answer : Response.json(answer);
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function createSdk(monetization: MonetizationConfig = {}): AgentFriendlyMiddleware {
  return new AgentFriendlyMiddleware({
    monetization: {
      enabled: true,
      walletAddress: WALLET,
      facilitator: { url: FACILITATOR_URL },
      routes: { "/reports/**": { price: "$0.01", description: "Market report" } },
      ...monetization,
    },
  });
}

interface PaymentTerms {
  x402Version: number;
  error: string;
  resource: { url: string; description?: string };
  accepts: Array<Record<string, unknown>>;
}

function decodeHeader<Value>(response: Response, name: string): Value {
  return JSON.parse(atob(response.headers.get(name) ?? "")) as Value;
}

function encodePayment(payment: unknown): Record<string, string> {
  return { "payment-signature": btoa(JSON.stringify(payment)) };
}

/** Ask for a report, read the terms, and pay exactly what they say (or with changes). */
async function requestAndPay(
  sdk: AgentFriendlyMiddleware,
  options: { accepted?: Record<string, unknown>; respond?: () => Response; path?: string } = {},
): Promise<Response> {
  const { path = "/reports/2026", respond = () => htmlResponse(REPORT) } = options;
  const challenge = await sdk.handle(agentRequest(path), respond);
  const [requirements] = decodeHeader<PaymentTerms>(challenge, "payment-required").accepts;
  const headers = encodePayment({
    x402Version: 2,
    accepted: { ...requirements, ...options.accepted },
    payload: { signature: "0xsigned" },
  });
  return sdk.handle(agentRequest(path, { headers }), respond);
}

describe("the challenge", () => {
  it("states the terms as x402 version 2 requires", async () => {
    const response = await createSdk().handle(agentRequest("/reports/2026?q=1"), () =>
      htmlResponse(REPORT),
    );
    expect(response.status).toBe(402);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(decodeHeader<PaymentTerms>(response, "payment-required")).toEqual({
      x402Version: 2,
      error: "PAYMENT-SIGNATURE header is required",
      resource: { url: "https://shop.example/reports/2026?q=1", description: "Market report" },
      accepts: [
        {
          scheme: "exact",
          network: "eip155:8453",
          amount: "10000",
          asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
          payTo: WALLET,
          maxTimeoutSeconds: 120,
          extra: { name: "USD Coin", version: "2" },
        },
      ],
    });
    expect(await response.text()).toContain("$0.01 USDC");
  });

  it("uses the wallet and network of the route when it has its own", async () => {
    const sdk = createSdk({
      routes: { "/reports/**": { price: 1, network: "base-sepolia", to: "0xother" } },
    });
    const response = await sdk.handle(agentRequest("/reports/1"), () => htmlResponse(REPORT));
    const [requirements] = decodeHeader<PaymentTerms>(response, "payment-required").accepts;
    expect(requirements).toMatchObject({
      network: "eip155:84532",
      payTo: "0xother",
      amount: "1000000",
      extra: { name: "USDC" },
    });
  });

  it("includes what the facilitator needs on Solana, and asks for it only once", async () => {
    const network = "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp";
    facilitator.mockReturnValue({
      kinds: [{ x402Version: 2, scheme: "exact", network, extra: { feePayer: "Sponsor111" } }],
    });
    const sdk = createSdk({ network: "solana-mainnet" });
    await sdk.handle(agentRequest("/reports/1"), () => htmlResponse(REPORT));
    const response = await sdk.handle(agentRequest("/reports/1"), () => htmlResponse(REPORT));
    const [requirements] = decodeHeader<PaymentTerms>(response, "payment-required").accepts;
    expect(requirements).toMatchObject({ network, extra: { feePayer: "Sponsor111" } });
    expect(facilitator).toHaveBeenCalledTimes(1);
  });

  it("is never shown to people, search engines or exempt paths", async () => {
    const sdk = createSdk({ exempt: ["/reports/free/**"] });
    const googlebot = { "user-agent": "Mozilla/5.0 (compatible; Googlebot/2.1)" };
    for (const request of [
      browserRequest("/reports/2026"),
      agentRequest("/reports/2026", { headers: googlebot }),
      agentRequest("/reports/free/sample"),
      agentRequest("/about"),
    ]) {
      const response = await sdk.handle(request, () => htmlResponse(REPORT));
      expect(response.status, request.path).toBe(200);
    }
  });
});

describe("paying", () => {
  it("verifies, runs the handler, settles, and returns the receipt", async () => {
    const steps: string[] = [];
    facilitator.mockImplementation((endpoint) => {
      steps.push(endpoint);
      return endpoint === "verify"
        ? { isValid: true }
        : { success: true, transaction: "0xabc", network: "eip155:8453" };
    });
    const response = await requestAndPay(createSdk(), {
      respond: () => {
        steps.push("handler");
        return htmlResponse(REPORT, { "cache-control": "public, max-age=60" });
      },
    });
    expect(steps).toEqual(["verify", "handler", "settle"]);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("# Report\n");
    expect(decodeHeader(response, "payment-response")).toMatchObject({ transaction: "0xabc" });
    expect(response.headers.get("cache-control")).toBe("private");
  });

  it("sends the facilitator the server's own requirements, not the client's copy", async () => {
    await requestAndPay(createSdk(), { accepted: { note: "client addition" } });
    const [, body] = facilitator.mock.calls[0] ?? [];
    expect(body?.["paymentRequirements"]).not.toHaveProperty("note");
    expect(body).toMatchObject({ x402Version: 2, paymentRequirements: { amount: "10000" } });
  });

  it("does not charge for a request that fails", async () => {
    for (const status of [404, 500]) {
      const response = await requestAndPay(createSdk(), {
        respond: () => new Response("no", { status }),
      });
      expect(response.status).toBe(status);
    }
    expect(facilitator.mock.calls.map(([endpoint]) => endpoint)).not.toContain("settle");
  });

  it("does not deliver content for a payment that does not settle", async () => {
    facilitator.mockImplementation((endpoint) =>
      endpoint === "verify"
        ? { isValid: true }
        : { success: false, errorReason: "insufficient_funds", transaction: "", network: "x" },
    );
    const response = await requestAndPay(createSdk());
    expect(response.status).toBe(402);
    expect(await response.text()).not.toContain("# Report");
    expect(decodeHeader(response, "payment-response")).toMatchObject({ success: false });
    expect(decodeHeader<PaymentTerms>(response, "payment-required").error).toBe(
      "insufficient_funds",
    );
  });
});

describe("payments that must be refused", () => {
  it("rejects the forged payment that version 0.3 accepted", async () => {
    const forged = { to: WALLET, amount: 999_999_999, network: "base-mainnet" };
    const headers = { "x-payment": btoa(JSON.stringify(forged)), ...encodePayment(forged) };
    const respond = vi.fn(() => htmlResponse(REPORT));
    const response = await createSdk().handle(agentRequest("/reports/1", { headers }), respond);
    expect(response.status).toBe(400);
    expect(respond).not.toHaveBeenCalled();
  });

  it("asks the facilitator, and believes it", async () => {
    facilitator.mockReturnValue({ isValid: false, invalidReason: "invalid_signature" });
    const response = await requestAndPay(createSdk());
    expect(response.status).toBe(402);
    expect(decodeHeader<PaymentTerms>(response, "payment-required").error).toBe(
      "invalid_signature",
    );
  });

  it.each([
    ["a lower amount", { amount: "1" }],
    ["another recipient", { payTo: "0x0000000000000000000000000000000000000000" }],
    ["another token", { asset: "0x0000000000000000000000000000000000000000" }],
    ["a test network", { network: "eip155:84532" }],
    ["another scheme", { scheme: "upto" }],
    ["a missing amount", { amount: undefined }],
  ])("refuses %s without asking the facilitator", async (_label, accepted) => {
    const response = await requestAndPay(createSdk(), { accepted });
    expect(response.status).toBe(402);
    expect(facilitator).not.toHaveBeenCalled();
  });

  it.each([
    "not base64!",
    btoa("not json"),
    btoa("null"),
    btoa('"text"'),
    btoa('{"x402Version":1}'),
  ])("answers 400 to the malformed header %s", async (value) => {
    const request = agentRequest("/reports/1", { headers: { "payment-signature": value } });
    expect((await createSdk().handle(request, () => htmlResponse(REPORT))).status).toBe(400);
  });

  it("fails closed when the facilitator is down or confused", async () => {
    const failures = [
      () => {
        throw new Error("connection refused");
      },
      () => new Response("Bad gateway", { status: 502 }),
      () => new Response("<html>", { status: 200 }),
      () => ({ unexpected: true }),
    ];
    for (const failure of failures) {
      facilitator.mockImplementation(failure);
      const response = await requestAndPay(createSdk());
      expect([402, 503]).toContain(response.status);
      expect(await response.text()).not.toContain("# Report");
    }
  });

  it("only accepts a literal true from the facilitator", async () => {
    for (const truthyValue of ["true", 1, {}]) {
      facilitator.mockImplementation((endpoint) =>
        endpoint === "verify" ? { isValid: truthyValue } : { success: true, transaction: "0x1" },
      );
      expect((await requestAndPay(createSdk())).status).toBe(402);

      facilitator.mockImplementation((endpoint) =>
        endpoint === "verify" ? { isValid: true } : { success: truthyValue, transaction: "0x1" },
      );
      expect((await requestAndPay(createSdk())).status).toBe(402);
    }
  });

  it("fails closed when settlement cannot be confirmed", async () => {
    facilitator.mockImplementation((endpoint) => {
      if (endpoint === "verify") return { isValid: true };
      throw new Error("timeout");
    });
    const response = await requestAndPay(createSdk());
    expect(response.status).toBe(503);
  });

  it("reads a rejection that comes with an error status", async () => {
    facilitator.mockImplementation(() =>
      Response.json({ isValid: false, invalidReason: "expired" }, { status: 400 }),
    );
    const response = await requestAndPay(createSdk());
    expect(decodeHeader<PaymentTerms>(response, "payment-required").error).toBe("expired");
  });
});

describe("facilitator authentication", () => {
  it("adds the headers created for each endpoint", async () => {
    const createHeaders = vi.fn(async (endpoint: string) => ({ authorization: `for ${endpoint}` }));
    const requests: Array<[string, string | null]> = [];
    const stubbedFetch = globalThis.fetch;
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      requests.push([url, new Headers(init?.headers).get("authorization")]);
      return stubbedFetch(url, init);
    });
    await requestAndPay(createSdk({ facilitator: { url: `${FACILITATOR_URL}/`, createHeaders } }));
    expect(requests).toEqual([
      [`${FACILITATOR_URL}/verify`, "for verify"],
      [`${FACILITATOR_URL}/settle`, "for settle"],
    ]);
  });
});

describe("TollBit", () => {
  it("redirects priced routes to the paywall and needs no wallet", async () => {
    const sdk = new AgentFriendlyMiddleware({
      monetization: {
        enabled: true,
        routes: { "/reports/**": { price: "$0.01" } },
        tollbit: { paywallSubdomain: "tollbit.shop.example" },
      },
    });
    const response = await sdk.handle(agentRequest("/reports/1?q=a%20b"), () =>
      htmlResponse(REPORT),
    );
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("https://tollbit.shop.example/reports/1?q=a%20b");
    expect((await sdk.handle(agentRequest("/about"), () => htmlResponse(REPORT))).status).toBe(200);
  });
});

describe("findMatchingPricing", () => {
  const routes = {
    "GET /api/premium/**": { price: "$0.001" },
    "POST /orders": { price: "$0.01" },
    "/reports": { price: "0.005" },
  };
  it.each([
    ["GET", "/api/premium/x", "$0.001"],
    ["POST", "/api/premium/x", undefined],
    ["POST", "/orders", "$0.01"],
    ["GET", "/orders", undefined],
    ["GET", "/reports", "0.005"],
    ["GET", "/%72eports", "0.005"],
    ["GET", "/public", undefined],
  ])("%s %s → %s", (method, path, price) => {
    expect(findMatchingPricing(method, path, routes)?.price).toBe(price);
  });

  it("uses the first matching route", () => {
    const overlapping = { "/a/**": { price: 1 }, "/**": { price: 2 } };
    expect(findMatchingPricing("GET", "/a/b", overlapping)?.price).toBe(1);
  });
});

describe("parsePrice", () => {
  it.each([
    ["$0.001", 1000],
    [0.1, 100_000],
    ["1", 1_000_000],
    ["$0.000001", 1],
  ])("%s → %d units", (price, units) => {
    expect(parsePrice(price)).toBe(units);
  });
  it.each(["free", "", 0, -1, "$0.0000001", Number.NaN, "1,50"])("rejects %s", (price) => {
    expect(() => parsePrice(price)).toThrow("Invalid price");
  });
});

describe("isExemptFromPayment", () => {
  const identity = {
    method: "rfc9421" as const,
    operatorDomain: "partner.example",
    agentId: "https://partner.example/keys",
    scopes: [],
  };
  it("accepts verified agents by domain or ID", () => {
    const context = makeContext({ tier: "verified-agent", verifiedIdentity: identity });
    expect(isExemptFromPayment(context, ["partner.example"])).toBe(true);
    expect(isExemptFromPayment(context, ["https://partner.example/keys"])).toBe(true);
    expect(isExemptFromPayment(context, ["other.example"])).toBe(false);
  });
  it("does not accept a name that anyone can claim", () => {
    expect(isExemptFromPayment(makeContext(), ["GPTBot", "OpenAI"])).toBe(false);
  });
  it("matches paths as patterns, not as substrings", () => {
    const context = makeContext({ path: "/premium/x/free" });
    expect(isExemptFromPayment(context, ["/free"])).toBe(false);
  });
});
