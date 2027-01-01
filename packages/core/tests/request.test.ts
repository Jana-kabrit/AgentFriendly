import { describe, expect, it } from "vitest";

import { fromWebRequest, MAX_REQUEST_BODY_LENGTH, normalizePath } from "../src/request.js";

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
  it("stops reading a body that is too long", async () => {
    let sentChunks = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        sentChunks += 1;
        if (sentChunks > 100) controller.close();
        else controller.enqueue(new Uint8Array(100_000).fill(32));
      },
    });
    const init = { method: "POST", body, duplex: "half" } as RequestInit;
    const { readBody } = fromWebRequest(new Request("https://shop.example/", init));
    expect((await readBody?.())?.length).toBeGreaterThan(MAX_REQUEST_BODY_LENGTH);
    expect(sentChunks).toBeLessThan(20);
  });

  it("decodes characters that are split between chunks", async () => {
    const [first, second] = [Uint8Array.of(0xc3), Uint8Array.of(0xa9)];
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(first);
        controller.enqueue(second);
        controller.close();
      },
    });
    const init = { method: "POST", body, duplex: "half" } as RequestInit;
    expect(await fromWebRequest(new Request("https://shop.example/", init)).readBody?.()).toBe("é");
    expect(await fromWebRequest(new Request("https://shop.example/")).readBody?.()).toBe("");
  });

  it("leaves the original body readable for the route handler", async () => {
    const original = new Request("https://internal/x", { method: "POST", body: "hello" });
    const request = fromWebRequest(original, { publicUrl: "https://shop.example/x?y=1" });
    expect(request.url).toBe("https://shop.example/x?y=1");
    expect(await request.readBody?.()).toBe("hello");
    expect(await original.text()).toBe("hello");
  });
});
