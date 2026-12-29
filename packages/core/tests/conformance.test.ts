/** Cases that the TypeScript and Python SDKs both have to pass. See /conformance. */
import { describe, expect, it } from "vitest";

import { matchesAnyPattern } from "../src/access/path-patterns.js";

import { readFixture } from "./support.js";

interface PathPatternFixture {
  cases: Array<{ pattern: string; path: string; matches: boolean }>;
}

describe("path patterns", () => {
  const { cases } = readFixture<PathPatternFixture>("path-patterns.json");
  it.each(cases)("$pattern against $path → $matches", ({ pattern, path, matches }) => {
    expect(matchesAnyPattern(path, [pattern])).toBe(matches);
  });
});
