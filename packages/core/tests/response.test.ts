/** What an agent, a person and a shared cache get to see. */
import { afterEach, describe, expect, it, vi } from "vitest";

import { AgentFriendlyMiddleware, getAgentContext } from "../src/middleware.js";

import { agentRequest, browserRequest, htmlResponse } from "./support.js";

import type { AgentFriendlyConfig } from "../src/types/config.js";

const PAGE = "<html><body><h1>Title</h1><p>Mail jane@corp.example</p></body></html>";

afterEach(() => vi.restoreAllMocks());

function handleAsAgent(
  config: AgentFriendlyConfig,
  response: () => Response,
  headers: Record<string, string> = {},
): Promise<Response> {
  return new AgentFriendlyMiddleware(config).handle(agentRequest("/page", { headers }), response);
}

describe("people", () => {
  it("receive the very response the site produced", async () => {
    const original = Response.json({ ok: true });
    const response = await new AgentFriendlyMiddleware().handle(
      browserRequest("/page"),
      () => original,
    );
    expect(response).toBe(original);
  });

  it("receive unchanged HTML that tells caches a markdown version exists", async () => {
    const response = await new AgentFriendlyMiddleware().handle(browserRequest("/page"), () =>
      htmlResponse(PAGE, { etag: '"1"', "cache-control": "public, max-age=60" }),
    );
    expect(await response.text()).toBe(PAGE);
    expect(response.headers.get("vary")).toBe("Accept");
    expect(response.headers.get("etag")).toBe('"1"');
    expect(response.headers.get("cache-control")).toBe("public, max-age=60");
    expect(response.headers.has("content-signal")).toBe(false);
  });

  it("do not get a Vary header when the page has no markdown version", async () => {
    const sdk = new AgentFriendlyMiddleware({ content: { excludeFromMarkdown: ["/page"] } });
    const response = await sdk.handle(browserRequest("/page"), () => htmlResponse(PAGE));
    expect(response.headers.has("vary")).toBe(false);
  });

  it("never have their data masked", async () => {
    const sdk = new AgentFriendlyMiddleware({ privacy: { enabled: true } });
    const response = await sdk.handle(browserRequest("/page"), () => htmlResponse(PAGE));
    expect(await response.text()).toContain("jane@corp.example");
  });
});

describe("markdown for agents", () => {
  it("replaces the body and the headers that described it", async () => {
    const response = await handleAsAgent({}, () =>
      htmlResponse(PAGE, {
        "content-length": String(PAGE.length),
        etag: '"1"',
        "last-modified": "Mon, 01 Jan 2026 00:00:00 GMT",
        "x-custom": "kept",
      }),
    );
    expect(await response.text()).toBe("# Title\n\nMail jane@corp.example\n");
    expect(response.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    expect(response.headers.get("content-signal")).toBe("ai-train=no, ai-input=yes, search=yes");
    expect(response.headers.get("x-custom")).toBe("kept");
    expect(Number(response.headers.get("x-markdown-tokens"))).toBeGreaterThan(0);
    for (const name of ["content-length", "etag", "last-modified"]) {
      expect(response.headers.has(name), name).toBe(false);
    }
  });

  it("keeps status and all cookies", async () => {
    const response = await handleAsAgent({}, () => {
      const headers = new Headers({ "content-type": "text/html" });
      headers.append("set-cookie", "a=1");
      headers.append("set-cookie", "b=2");
      return new Response(PAGE, { status: 404, headers });
    });
    expect(response.status).toBe(404);
    expect(response.headers.getSetCookie()).toEqual(["a=1", "b=2"]);
  });

  it("is private, because not every shared cache looks at Vary", async () => {
    for (const accept of ["*/*", "text/markdown"]) {
      const response = await handleAsAgent(
        {},
        () => htmlResponse(PAGE, { "cache-control": "public, max-age=600", vary: "Cookie" }),
        { accept },
      );
      expect(response.headers.get("cache-control")).toBe("private");
      expect(response.headers.get("vary")).toBe("Cookie, Accept");
    }
  });

  it("does not weaken no-store", async () => {
    const response = await handleAsAgent({}, () =>
      htmlResponse(PAGE, { "cache-control": "no-store" }),
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("can be switched off, along with the token header", async () => {
    const asHtml = await handleAsAgent({ content: { markdown: false } }, () => htmlResponse(PAGE));
    expect(await asHtml.text()).toBe(PAGE);
    const withoutTokens = await handleAsAgent({ content: { tokenHeader: false } }, () =>
      htmlResponse(PAGE),
    );
    expect(withoutTokens.headers.has("x-markdown-tokens")).toBe(false);
  });

  it("falls back to HTML for very large pages and for invalid selectors", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const largePage = `<html><body>${"<p>x</p>".repeat(200_000)}</body></html>`;
    const large = await handleAsAgent({}, () => htmlResponse(largePage));
    expect(large.headers.get("content-type")).toContain("text/html");
    expect(await large.text()).toBe(largePage);

    const broken = await handleAsAgent({ content: { stripSelectors: ["!!"] } }, () =>
      htmlResponse(PAGE),
    );
    expect(await broken.text()).toBe(PAGE);
  });

  it("leaves other content types and empty bodies alone", async () => {
    const image = await handleAsAgent(
      {},
      () => new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "image/png" } }),
    );
    expect(new Uint8Array(await image.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));

    const notModified = await handleAsAgent(
      {},
      () => new Response(null, { status: 304, headers: { "content-type": "text/html" } }),
    );
    expect(notModified.status).toBe(304);
  });

  it("decodes pages with the encoding they declare", async () => {
    const latin1 = Uint8Array.from("<h1>Caf\u00e9</h1>", (character) => character.charCodeAt(0));
    const respond = (contentType: string) => () =>
      new Response(latin1, { headers: { "content-type": contentType } });

    const converted = await handleAsAgent({}, respond("text/html; charset=iso-8859-1"));
    expect(await converted.text()).toBe("# Café\n");

    const unchanged = await handleAsAgent(
      { privacy: { enabled: true }, content: { markdown: false } },
      respond("text/html; charset=iso-8859-1"),
    );
    expect(unchanged.headers.get("content-type")).toBe("text/html; charset=iso-8859-1");
    expect(new Uint8Array(await unchanged.arrayBuffer())).toEqual(latin1);

    const unknown = await handleAsAgent({}, respond("text/html; charset=does-not-exist"));
    expect(await unknown.text()).toBe("# Caf\ufffd\n");
  });

  it("passes compressed bodies through instead of corrupting them", async () => {
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    const response = await handleAsAgent({}, () =>
      htmlResponse("compressed-bytes", { "content-encoding": "br" }),
    );
    expect(await response.text()).toBe("compressed-bytes");
    expect(warning).toHaveBeenCalledOnce();
  });
});

describe("PII masking", () => {
  const config: AgentFriendlyConfig = {
    privacy: { enabled: true, excludeRoutes: ["/public/**"] },
  };

  it("applies to markdown, HTML, JSON and plain text", async () => {
    const asHtml = { ...config, content: { markdown: false } };
    const bodies = [
      await handleAsAgent(config, () => htmlResponse(PAGE)),
      await handleAsAgent(asHtml, () => htmlResponse(PAGE)),
      await handleAsAgent(config, () => Response.json({ email: "jane@corp.example" })),
      await handleAsAgent(config, () => new Response("jane@corp.example")),
    ];
    for (const response of bodies) {
      const text = await response.text();
      expect(text).toContain("[EMAIL]");
      expect(text).not.toContain("jane@corp.example");
      expect(response.headers.get("cache-control")).toBe("private");
    }
  });

  it("declares the encoding of the masked text", async () => {
    const latin1 = Uint8Array.from("Caf\u00e9: a@b.io", (character) => character.charCodeAt(0));
    const response = await handleAsAgent(
      { privacy: { enabled: true } },
      () => new Response(latin1, { headers: { "content-type": 'text/plain; charset="latin1"' } }),
    );
    expect(await response.text()).toBe("Café: [EMAIL]");
    expect(response.headers.get("content-type")).toBe("text/plain; charset=utf-8");
  });

  it("does not hold back events of a stream that stays open", async () => {
    const body = new ReadableStream<Uint8Array>({
      start: (controller) => controller.enqueue(new TextEncoder().encode("data: 1\n\n")),
    });
    const response = await handleAsAgent(
      { privacy: { enabled: true } },
      () => new Response(body, { headers: { "content-type": "text/event-stream" } }),
    );
    const firstChunk = await response.body?.getReader().read();
    expect(new TextDecoder().decode(firstChunk?.value as Uint8Array)).toBe("data: 1\n\n");
  });

  it("can be limited to some routes", async () => {
    const response = await new AgentFriendlyMiddleware(config).handle(
      agentRequest("/public/contact"),
      () => new Response("jane@corp.example"),
    );
    expect(await response.text()).toBe("jane@corp.example");
  });
});

describe("handle()", () => {
  it("makes the context available while the route handler runs, and only then", async () => {
    const sdk = new AgentFriendlyMiddleware();
    let tierInHandler: string | undefined;
    await sdk.handle(agentRequest("/page"), async () => {
      await Promise.resolve();
      tierInHandler = getAgentContext()?.tier;
      return new Response("ok");
    });
    expect(tierInHandler).toBe("known-agent");
    expect(getAgentContext()).toBeNull();
  });

  it("does not call the route handler for a refused request", async () => {
    const routeHandler = vi.fn(() => new Response("secret"));
    const sdk = new AgentFriendlyMiddleware({ access: { deny: ["/page"] } });
    const response = await sdk.handle(agentRequest("/page"), routeHandler);
    expect(response.status).toBe(403);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(routeHandler).not.toHaveBeenCalled();
  });

  it("sends no body in answer to HEAD", async () => {
    const response = await new AgentFriendlyMiddleware().handle(
      agentRequest("/llms.txt", { method: "HEAD" }),
      () => new Response("unused"),
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("");
  });

  it("lets errors of the route handler through", async () => {
    const failure = new Error("database is down");
    await expect(
      new AgentFriendlyMiddleware().handle(agentRequest("/page"), () => Promise.reject(failure)),
    ).rejects.toBe(failure);
  });
});
