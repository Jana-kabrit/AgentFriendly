/** Cases that the TypeScript and Python SDKs both have to pass. See /conformance. */
import { describe, expect, it } from "vitest";

import { matchesAnyPattern } from "../src/access/path-patterns.js";
import { runDetectionPipeline } from "../src/detection/pipeline.js";
import { analyzeAcceptHeader } from "../src/detection/signal-accept-header.js";

import { readFixture } from "./support.js";

interface AcceptHeaderFixture {
  cases: Array<{ label: string; accept: string | null; prefersMarkdown: boolean }>;
}
interface RequestFixture {
  cases: Array<{ label: string; headers: Record<string, string>; tier: string }>;
}
interface PathPatternFixture {
  cases: Array<{ pattern: string; path: string; matches: boolean }>;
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
