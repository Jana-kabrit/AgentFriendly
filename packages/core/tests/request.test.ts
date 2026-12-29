import { describe, expect, it } from "vitest";

import { fromWebRequest, normalizePath } from "../src/request.js";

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

describe("fromWebRequest", () => {
  it("leaves the original body readable for the route handler", async () => {
    const original = new Request("https://internal/x", { method: "POST", body: "hello" });
    const request = fromWebRequest(original, { publicUrl: "https://shop.example/x?y=1" });
    expect(request.url).toBe("https://shop.example/x?y=1");
    expect(await request.readBody?.()).toBe("hello");
    expect(await original.text()).toBe("hello");
  });
});
