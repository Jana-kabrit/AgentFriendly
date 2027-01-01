import { describe, expect, it } from "vitest";

import { normalizePath } from "../src/request.js";

describe("normalizePath", () => {
  it.each([
    ["/", "/"],
    ["", "/"],
    ["/docs/", "/docs"],
    ["//docs///intro//", "/docs/intro"],
    ["/%64ocs/%69ntro", "/docs/intro"],
    ["/docs%2Fintro", "/docs/intro"],
    ["/a/../../b", "/b"],
    ["/a/%2e%2e/b", "/b"],
    ["/%252e%252e/b", "/%2e%2e/b"],
    ["/docs/%ZZ/%61", "/docs/%ZZ/a"],
  ])("%s → %s", (rawPath, expected) => {
    expect(normalizePath(rawPath)).toBe(expected);
  });
});
