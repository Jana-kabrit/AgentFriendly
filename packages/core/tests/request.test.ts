import { Readable } from "node:stream";

import { describe, expect, it } from "vitest";

import { fromNodeRequest, fromWebRequest, normalizePath } from "../src/request.js";

import type { NodeRequestLike } from "../src/request.js";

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

function nodeRequest(body: string, headers: NodeRequestLike["headers"] = {}): NodeRequestLike {
  return Object.assign(Readable.from([Buffer.from(body)]), { method: "post", headers });
}

describe("fromNodeRequest", () => {
  const url = "https://shop.example/search?q=shoes&q=boots";

  it("translates method, URL, query and headers", () => {
    const headers = { accept: "text/html", "x-list": ["a", "b"], "x-missing": undefined };
    const request = fromNodeRequest(nodeRequest("", headers), { url, ip: "192.0.2.1" });
    expect(request).toMatchObject({
      method: "POST",
      url,
      path: "/search",
      query: { q: "boots" },
      headers: { accept: "text/html", "x-list": "a, b" },
      ip: "192.0.2.1",
    });
    expect(request.headers).not.toHaveProperty("x-missing");
  });

  it("reads the body only on demand, also when characters are split across chunks", async () => {
    const bytes = Buffer.from('{"name":"Zoë"}');
    const chunks = Readable.from([bytes.subarray(0, 12), bytes.subarray(12)]);
    const request = fromNodeRequest(Object.assign(chunks, { headers: {} }), { url });
    expect(await request.readBody?.()).toBe('{"name":"Zoë"}');
  });

  it("uses the result of a body parser that ran before", async () => {
    const request = fromNodeRequest(nodeRequest("ignored"), { url, parsedBody: { name: "x" } });
    expect(await request.readBody?.()).toBe('{"name":"x"}');
  });

  it("falls back to the address reported by a proxy", () => {
    const headers = { "x-forwarded-for": "198.51.100.7, 10.0.0.1" };
    expect(fromNodeRequest(nodeRequest("", headers), { url }).ip).toBe("198.51.100.7");
    expect(fromNodeRequest(nodeRequest(""), { url }).ip).toBeNull();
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
