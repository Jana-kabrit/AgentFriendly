/** Cases that the TypeScript and Python SDKs both have to pass. See /conformance. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { matchesAnyPattern } from "../src/access/path-patterns.js";
import { htmlToMarkdown } from "../src/content/html-to-markdown.js";
import { runDetectionPipeline } from "../src/detection/pipeline.js";
import { analyzeAcceptHeader } from "../src/detection/signal-accept-header.js";
import { clearSignatureDirectories } from "../src/detection/signature-directory.js";
import { verifyWebBotAuth } from "../src/detection/verifier-web-bot-auth.js";
import { AgentFriendlyMiddleware } from "../src/middleware.js";
import { validateDelegationToken } from "../src/multitenancy/token-issuer.js";
import { maskJsonText, maskTextContent } from "../src/privacy/masker.js";

import { agentRequest, readFixture } from "./support.js";

import type { LlmsTxtConfig } from "../src/types/config.js";
import type { ToolDefinition } from "../src/types/tool-definition.js";

interface AcceptHeaderFixture {
  cases: Array<{ label: string; accept: string | null; prefersMarkdown: boolean }>;
}
interface RequestFixture {
  cases: Array<{ label: string; headers: Record<string, string>; tier: string }>;
}
interface PathPatternFixture {
  cases: Array<{ pattern: string; path: string; matches: boolean }>;
}
interface DiscoveryFixture {
  site: LlmsTxtConfig;
  tools: Array<Omit<ToolDefinition, "tool" | "pricing"> & { name: string; price?: number }>;
  files: Record<string, string>;
}
interface DelegationTokenFixture {
  secret: string;
  userId: string;
  tenantId: string;
  grantedScopes: string[];
  tokens: Record<string, string>;
}
interface HtmlFixture {
  cases: Array<{ label: string; html: string; markdown: string }>;
}
interface PiiFixture {
  text: Array<{ label: string; input: string; output: string }>;
  json: Array<{ label: string; input: string; output: string }>;
}
interface SignatureFixture {
  signatureAgentHost: string;
  cases: Array<{
    label: string;
    publicKey: Record<string, string>;
    targetUrl: string;
    createdMs: number;
    headers: Record<string, string>;
  }>;
}

describe("Accept headers", () => {
  const { cases } = readFixture<AcceptHeaderFixture>("accept-headers.json");
  it.each(cases)("$label → prefersMarkdown: $prefersMarkdown", ({ accept, prefersMarkdown }) => {
    expect(analyzeAcceptHeader(accept ?? undefined).prefersMarkdown).toBe(prefersMarkdown);
  });
});

describe("trust tiers", () => {
  const { cases } = readFixture<RequestFixture>("requests.json");
  it.each(cases)("$label → $tier", async ({ headers, tier }) => {
    const context = await runDetectionPipeline({
      method: "GET",
      url: "https://shop.example/",
      path: "/",
      headers,
      body: null,
      query: {},
      ip: null,
    });
    expect(context.tier).toBe(tier);
    expect(context.isAgent).toBe(tier !== "human");
  });
});

describe("path patterns", () => {
  const { cases } = readFixture<PathPatternFixture>("path-patterns.json");
  it.each(cases)("$pattern against $path → $matches", ({ pattern, path, matches }) => {
    expect(matchesAnyPattern(path, [pattern])).toBe(matches);
  });
});

describe("discovery files", () => {
  const { site, tools, files } = readFixture<DiscoveryFixture>("discovery.json");
  const agentFriendly = new AgentFriendlyMiddleware({ discovery: { llmsTxt: site } });
  for (const { name, price, ...definition } of tools) {
    const pricing = price ? { pricing: { model: "per-request", amount: price } as const } : {};
    agentFriendly.registerTool({ tool: name, ...definition, ...pricing }, () => null);
  }

  it.each(Object.entries(files))("%s", async (path, content) => {
    const { earlyResponse } = await agentFriendly.process(agentRequest(path));
    expect(earlyResponse?.body).toBe(content);
  });
});

describe("delegation tokens", () => {
  const { tokens, secret, ...expected } =
    readFixture<DelegationTokenFixture>("delegation-tokens.json");

  it.each(Object.entries(tokens))("issued by the %s SDK", async (_sdk, token) => {
    const config = { enabled: true, tokenSecret: secret };
    const { userId, tenantId, grantedScopes } = expected;
    const { tenantContext } = await validateDelegationToken(token, config);
    expect(tenantContext).toMatchObject({ userId, tenantId, grantedScopes });
  });
});

describe("HTML to markdown", () => {
  const { cases } = readFixture<HtmlFixture>("html.json");
  it.each(cases)("$label", ({ html, markdown }) => {
    expect(htmlToMarkdown(html, "https://shop.example/docs/intro").markdown).toBe(markdown);
  });
});

describe("PII masking", () => {
  const fixture = readFixture<PiiFixture>("pii.json");
  it.each(fixture.text)("text: $label", ({ input, output }) => {
    expect(maskTextContent(input, { enabled: true })).toBe(output);
  });
  it.each(fixture.json)("JSON: $label", ({ input, output }) => {
    expect(maskJsonText(input, { enabled: true })).toBe(output);
  });
});

describe("Web Bot Auth official test vectors", () => {
  const { cases, signatureAgentHost } = readFixture<SignatureFixture>("web-bot-auth.json");
  const signedByAgent = cases.filter(({ headers }) => "signature-agent" in headers);
  const withoutAgent = cases.filter(({ headers }) => !("signature-agent" in headers));

  beforeEach(() => {
    clearSignatureDirectories();
    vi.useFakeTimers({ toFake: ["Date"] });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it.each(signedByAgent)("accepts $label", async ({ publicKey, targetUrl, createdMs, headers }) => {
    vi.setSystemTime(createdMs + 60_000);
    vi.stubGlobal("fetch", async () => Response.json({ keys: [publicKey] }));

    const result = await verifyWebBotAuth({ method: "GET", url: targetUrl, headers }, [
      signatureAgentHost,
    ]);
    expect(result.errorReason).toBeNull();
    expect(result.identity).toMatchObject({
      method: "rfc9421",
      operatorDomain: signatureAgentHost,
      agentId: `https://${signatureAgentHost}/.well-known/http-message-signatures-directory`,
    });
  });

  it.each(signedByAgent)("rejects $label on another host", async (testCase) => {
    vi.setSystemTime(testCase.createdMs + 60_000);
    vi.stubGlobal("fetch", async () => Response.json({ keys: [testCase.publicKey] }));

    const result = await verifyWebBotAuth(
      { method: "GET", url: "https://other.example/path/to/resource", headers: testCase.headers },
      [signatureAgentHost],
    );
    expect(result.identity).toBeNull();
  });

  it.each(withoutAgent)("does not attribute $label to anyone", async (testCase) => {
    vi.setSystemTime(testCase.createdMs + 60_000);
    const { targetUrl: url, headers } = testCase;
    const result = await verifyWebBotAuth({ method: "GET", url, headers }, [signatureAgentHost]);
    expect(result.identity).toBeNull();
    expect(result.errorReason).toContain("Signature-Agent header is missing");
  });
});
