/** Signature verification against a hostile client and an unreliable key directory. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sign } from "web-bot-auth";
import { signerFromJWK } from "web-bot-auth/crypto";

import { clearSignatureDirectories } from "../../src/detection/signature-directory.js";
import { verifyWebBotAuth } from "../../src/detection/verifier-web-bot-auth.js";
import { AgentFriendlyMiddleware } from "../../src/middleware.js";
import { agentRequest, BROWSER_HEADERS } from "../support.js";

import type { SignatureVerificationResult } from "../../src/detection/verifier-web-bot-auth.js";
import type { AgentRequest } from "../../src/types/agent-request.js";

const TRUSTED_HOST = "agents.example";
const DIRECTORY_URL = `https://${TRUSTED_HOST}/.well-known/http-message-signatures-directory`;
const PAGE_URL = "https://shop.example/docs?page=2";

interface KeyPair {
  privateKey: JsonWebKey;
  publicKey: JsonWebKey;
}

async function createKeyPair(): Promise<KeyPair> {
  const keyPair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  return {
    privateKey: await crypto.subtle.exportKey("jwk", keyPair.privateKey),
    publicKey: await crypto.subtle.exportKey("jwk", keyPair.publicKey),
  };
}

interface SigningOptions {
  signatureAgent?: string;
  url?: string;
  createdSecondsAgo?: number;
  lifetimeSeconds?: number;
  coverMethod?: boolean;
}

/** Create a request signed by an agent, the way a real one would. */
async function signedRequest(
  { privateKey }: KeyPair,
  options: SigningOptions = {},
): Promise<AgentRequest> {
  const { signatureAgent = `sig1="https://${TRUSTED_HOST}"`, url = PAGE_URL } = options;
  const { createdSecondsAgo = 0, lifetimeSeconds = 300 } = options;
  const created = new Date(Date.now() - createdSecondsAgo * 1000);
  const request = new Request(url, { headers: { "signature-agent": signatureAgent } });
  const fields = await sign(request, {
    signer: await signerFromJWK(privateKey),
    created,
    expires: new Date(created.getTime() + lifetimeSeconds * 1000),
    ...(options.coverMethod ? { additionalComponents: ["@method"] } : {}),
  });
  return {
    ...agentRequest("/docs"),
    url,
    headers: {
      ...BROWSER_HEADERS,
      "signature-agent": signatureAgent,
      "signature-input": fields.signatureInput,
      signature: fields.signature,
    },
  };
}

let keyPair: KeyPair;
const fetchDirectory = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
const verify = (request: AgentRequest): Promise<SignatureVerificationResult> =>
  verifyWebBotAuth(request, [TRUSTED_HOST]);

beforeEach(async () => {
  keyPair = await createKeyPair();
  clearSignatureDirectories();
  fetchDirectory.mockReset();
  fetchDirectory.mockImplementation(async () => Response.json({ keys: [keyPair.publicKey] }));
  vi.stubGlobal("fetch", fetchDirectory);
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("valid signatures", () => {
  it("identifies the operator by the key directory", async () => {
    const { identity, errorReason } = await verify(await signedRequest(keyPair));
    expect(errorReason).toBeNull();
    expect(identity).toEqual({
      method: "rfc9421",
      operatorDomain: TRUSTED_HOST,
      agentId: DIRECTORY_URL,
      scopes: [],
    });
    expect(fetchDirectory).toHaveBeenCalledWith(
      DIRECTORY_URL,
      expect.objectContaining({ redirect: "error" }),
    );
  });

  it("accepts the legacy string form of Signature-Agent", async () => {
    const request = await signedRequest(keyPair, { signatureAgent: `"https://${TRUSTED_HOST}"` });
    expect((await verify(request)).identity).not.toBeNull();
  });

  it("raises a request with a plain browser user agent to verified-agent", async () => {
    const sdk = new AgentFriendlyMiddleware({
      detection: { trustedSignatureAgents: [TRUSTED_HOST] },
      discovery: { siteUrl: "https://shop.example" },
    });
    const { context } = await sdk.process(await signedRequest(keyPair));
    expect(context.tier).toBe("verified-agent");
    expect(context.signals).toContain("rfc9421-signature");
  });

  it("can trust a key set at a specific URL", async () => {
    const keySetUrl = "https://cdn.example/keys/agent.json";
    const request = await signedRequest(keyPair, { signatureAgent: `sig1="${keySetUrl}"` });
    expect((await verifyWebBotAuth(request, [keySetUrl])).identity?.agentId).toBe(keySetUrl);
    expect((await verifyWebBotAuth(request, ["cdn.example"])).identity).toBeNull();
  });
});

describe("requests from an attacker", () => {
  it("does not verify or fetch keys for a signature agent the site does not trust", async () => {
    const attackerUrls = [
      "https://attacker.example",
      "https://169.254.169.254/latest/meta-data",
      "https://localhost:8443",
      `https://${TRUSTED_HOST}.attacker.example`,
      `https://${TRUSTED_HOST}@attacker.example`,
      `https://${TRUSTED_HOST}/other/path`,
      `https://${TRUSTED_HOST}:8443`,
    ];
    for (const url of attackerUrls) {
      const request = await signedRequest(keyPair, { signatureAgent: `sig1="${url}"` });
      expect((await verify(request)).identity, url).toBeNull();
    }
    expect(fetchDirectory).not.toHaveBeenCalled();
  });

  it("rejects a key that the trusted operator does not publish", async () => {
    const attackerKeys = await createKeyPair();
    expect((await verify(await signedRequest(attackerKeys))).identity).toBeNull();
  });

  it("does not use a key of one trusted operator for another", async () => {
    const otherHost = "other-agents.example";
    fetchDirectory.mockImplementation(async (url) =>
      Response.json({ keys: url.includes(otherHost) ? [] : [keyPair.publicKey] }),
    );
    const trusted = [TRUSTED_HOST, otherHost];
    expect((await verifyWebBotAuth(await signedRequest(keyPair), trusted)).identity).not.toBeNull();

    const impersonation = await signedRequest(keyPair, {
      signatureAgent: `sig1="https://${otherHost}"`,
    });
    expect((await verifyWebBotAuth(impersonation, trusted)).identity).toBeNull();
  });

  it("rejects a signature captured on another site", async () => {
    const request = await signedRequest(keyPair, { url: "https://attacker.example/" });
    expect((await verify({ ...request, url: PAGE_URL })).identity).toBeNull();
  });

  it("rejects a signature for another site, even if the client names that site as the host", async () => {
    const request = await signedRequest(keyPair, { url: "https://attacker.example/docs" });
    const detection = { trustedSignatureAgents: [TRUSTED_HOST] };
    const tierWith = async (siteUrl?: string): Promise<string> => {
      const discovery = siteUrl === undefined ? {} : { siteUrl };
      const sdk = new AgentFriendlyMiddleware({ detection, discovery });
      return (await sdk.process(request)).context.tier;
    };
    expect(await tierWith("https://shop.example")).toBe("human");
    expect(await tierWith()).toBe("human");
    expect(await tierWith("https://attacker.example")).toBe("verified-agent");
  });

  it("rejects a changed method if the signature covers it", async () => {
    const request = await signedRequest(keyPair, { coverMethod: true });
    expect((await verify(request)).identity).not.toBeNull();
    expect((await verify({ ...request, method: "POST" })).identity).toBeNull();
  });

  it("rejects expired signatures and signatures from the future", async () => {
    const expired = await signedRequest(keyPair, { createdSecondsAgo: 600, lifetimeSeconds: 300 });
    const premature = await signedRequest(keyPair, { createdSecondsAgo: -600 });
    expect((await verify(expired)).identity).toBeNull();
    expect((await verify(premature)).identity).toBeNull();
  });

  it("rejects a signature that was created too long ago, however late it expires", async () => {
    const twoDays = 2 * 24 * 60 * 60;
    const stale = await signedRequest(keyPair, {
      createdSecondsAgo: twoDays,
      lifetimeSeconds: 365 * 24 * 60 * 60,
    });
    expect((await verify(stale)).identity).toBeNull();
  });

  it.each([
    ["garbage", { "signature-input": ";;;", signature: "???" }],
    ["empty values", { "signature-input": "", signature: "" }],
    ["no signature header", { signature: undefined }],
    ["a parameter removed", { "signature-input": 'sig1=("@authority");keyid="x"' }],
    ["another algorithm", { "signature-input": 'sig1=("@authority");alg="hmac-sha256"' }],
  ])("survives malformed headers: %s", async (_label, changes) => {
    const request = await signedRequest(keyPair);
    const headers = Object.fromEntries(
      Object.entries({ ...request.headers, ...changes }).filter(([, value]) => value !== undefined),
    ) as Record<string, string>;
    const { identity, errorReason } = await verify({ ...request, headers });
    expect(identity).toBeNull();
    expect(errorReason).toBeTruthy();
  });

  it("keeps an unverifiable request at the tier its other signals earn", async () => {
    const sdk = new AgentFriendlyMiddleware({
      detection: { trustedSignatureAgents: [TRUSTED_HOST] },
      discovery: { siteUrl: "https://shop.example" },
    });
    const request = await signedRequest(await createKeyPair());
    expect((await sdk.process(request)).context.tier).toBe("human");
  });
});

describe("key directory", () => {
  it("is fetched once for concurrent and later requests", async () => {
    const request = await signedRequest(keyPair);
    await Promise.all([verify(request), verify(request), verify(request)]);
    await verify(request);
    expect(fetchDirectory).toHaveBeenCalledTimes(1);
  });

  it("is refreshed after an hour, so removed keys stop working", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    expect((await verify(await signedRequest(keyPair))).identity).not.toBeNull();

    fetchDirectory.mockImplementation(async () => Response.json({ keys: [] }));
    vi.setSystemTime(Date.now() + 61 * 60 * 1000);
    expect((await verify(await signedRequest(keyPair))).identity).toBeNull();
  });

  it("keeps serving known keys during an outage", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    expect((await verify(await signedRequest(keyPair))).identity).not.toBeNull();

    fetchDirectory.mockRejectedValue(new Error("connection refused"));
    vi.setSystemTime(Date.now() + 61 * 60 * 1000);
    expect((await verify(await signedRequest(keyPair))).identity).not.toBeNull();
  });

  it("is retried a minute after a failure, not on every request", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    fetchDirectory.mockResolvedValueOnce(new Response("down", { status: 503 }));
    expect((await verify(await signedRequest(keyPair))).identity).toBeNull();
    expect((await verify(await signedRequest(keyPair))).identity).toBeNull();
    expect(fetchDirectory).toHaveBeenCalledTimes(1);

    vi.setSystemTime(Date.now() + 61 * 1000);
    expect((await verify(await signedRequest(keyPair))).identity).not.toBeNull();
  });

  it.each([
    [
      "an oversized key set",
      () => Response.json({ keys: [keyPair.publicKey], padding: "x".repeat(100_000) }),
    ],
    ["HTML", () => new Response("<html></html>")],
    ["JSON that is not a key set", () => Response.json({ hello: "world" })],
  ])("rejects %s", async (_label, createResponse) => {
    fetchDirectory.mockImplementation(async () => createResponse());
    expect((await verify(await signedRequest(keyPair))).identity).toBeNull();
  });

  it("ignores unsupported keys next to a usable one", async () => {
    const unsupportedKey = { kty: "EC", crv: "P-256", x: "AA", y: "AA" };
    fetchDirectory.mockImplementation(async () =>
      Response.json({ keys: [unsupportedKey, keyPair.publicKey] }),
    );
    expect((await verify(await signedRequest(keyPair))).identity).not.toBeNull();
  });
});
