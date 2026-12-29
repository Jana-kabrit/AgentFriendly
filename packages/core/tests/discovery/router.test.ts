import { describe, expect, it, vi } from "vitest";

import { AgentFriendlyMiddleware } from "../../src/middleware.js";
import { agentRequest, browserRequest } from "../support.js";

import type { AgentFriendlyConfig, DiscoveryConfig } from "../../src/types/config.js";

function createSdk(config: AgentFriendlyConfig = {}): AgentFriendlyMiddleware {
  const sdk = new AgentFriendlyMiddleware(config);
  sdk.registerTool(
    {
      tool: "searchProducts",
      description: "Search the catalog",
      version: "2.1.0",
      schema: {
        type: "object",
        properties: {
          query: { type: "string", description: "Words to look for" },
          sort: { type: "string", enum: ["price", "name"] },
        },
        required: ["query"],
      },
    },
    vi.fn(),
  );
  return sdk;
}

async function read(sdk: AgentFriendlyMiddleware, path: string): Promise<string | null> {
  return (await sdk.process(agentRequest(path))).earlyResponse?.body ?? null;
}

describe("switches", () => {
  const files = [
    ["llmsTxt", "/llms.txt"],
    ["agentJson", "/.well-known/agent.json"],
    ["webagentsMd", "/webagents.md"],
    ["agentTools", "/.well-known/agent-tools.json"],
  ] as const;

  it.each(files)("%s: false leaves only %s to the site", async (option, path) => {
    const sdk = createSdk({ discovery: { [option]: false } as DiscoveryConfig });
    for (const [, otherPath] of files) {
      expect((await read(sdk, otherPath)) === null, otherPath).toBe(otherPath === path);
    }
  });

  it("do not leave links to files that are switched off", async () => {
    const sdk = createSdk({ discovery: { webagentsMd: false, agentTools: false } });
    const llmsTxt = await read(sdk, "/llms.txt");
    expect(llmsTxt).toContain("/.well-known/agent.json");
    expect(llmsTxt).not.toMatch(/webagents\.md|agent-tools\.json/);
    expect(await read(sdk, "/.well-known/agent.json")).not.toContain("agent-tools.json");
  });
});

describe("caching", () => {
  const paths = ["/llms.txt", "/webagents.md", "/.well-known/agent.json"];

  async function cacheControl(sdk: AgentFriendlyMiddleware, path: string): Promise<string> {
    const { earlyResponse } = await sdk.process(agentRequest(path));
    return earlyResponse?.headers["Cache-Control"] ?? "";
  }

  it.each(paths)(
    "%s is private while its links depend on the host of the request",
    async (path) => {
      expect(await cacheControl(createSdk(), path)).toMatch(/^private, max-age=/);
    },
  );

  it.each(paths)("%s is public with a configured address", async (path) => {
    const sdk = createSdk({ discovery: { siteUrl: "https://shop.example" } });
    expect(await cacheControl(sdk, path)).toMatch(/^public, max-age=/);
  });
});

describe("links", () => {
  it("use the address of the request, or the configured one", async () => {
    expect(await read(createSdk(), "/llms.txt")).toContain("(https://shop.example/agent/tools/");
    const pinned = createSdk({ discovery: { siteUrl: "https://www.shop.example" } });
    const llmsTxt = await read(pinned, "/llms.txt");
    expect(llmsTxt).toContain("(https://www.shop.example/");
    expect(llmsTxt).not.toContain("(https://shop.example/");
  });

  it("point to endpoints that exist", async () => {
    const sdk = createSdk({ tools: { basePath: "/ai" } });
    const manifest = JSON.parse((await read(sdk, "/.well-known/agent-tools.json")) ?? "") as {
      tools: Record<string, { endpoint: string }>;
    };
    const { pathname } = new URL(manifest.tools["searchProducts"]?.endpoint ?? "");
    const { earlyResponse } = await sdk.process(agentRequest(pathname, { body: { query: "x" } }));
    expect(earlyResponse?.status).toBe(200);
  });
});

describe("llms.txt", () => {
  it("follows the llmstxt.org format", async () => {
    const sdk = createSdk({
      discovery: {
        llmsTxt: {
          title: "Shop",
          description: "Sells things.",
          manualEntries: [
            { url: "/docs", title: "Docs", description: "How to order", section: "Help" },
            { url: "https://blog.example/", description: "News" },
          ],
        },
      },
    });
    expect(await read(sdk, "/llms.txt")).toMatchInlineSnapshot(`
      "# Shop

      > Sells things.

      ## Help

      - [Docs](https://shop.example/docs): How to order

      ## Pages

      - [https://blog.example/](https://blog.example/): News

      ## Tools

      - [searchProducts](https://shop.example/agent/tools/searchProducts): Search the catalog (POST)

      ## Agent Discovery

      - [Agent Manifest](https://shop.example/.well-known/agent.json): Agent Handshake Protocol manifest
      - [Tool Definitions](https://shop.example/.well-known/agent-tools.json): JSON Schema definitions of all tools
      - [Tool Signatures](https://shop.example/webagents.md): Readable list of all tools
      "
    `);
  });
});

describe("webagents.md", () => {
  it("shows how to call each tool", async () => {
    const text = await read(createSdk(), "/webagents.md");
    expect(text).toContain(
      'async function searchProducts(input: { query: string; sort?: "price" | "name" }): Promise<unknown>',
    );
    expect(text).toContain("POST https://shop.example/agent/tools/searchProducts");
    expect(text).toContain("| `query` | `string` | Yes | Words to look for |");
  });
});

describe("agent.json", () => {
  it("announces only the modes that work", async () => {
    const plain = JSON.parse((await read(createSdk(), "/.well-known/agent.json")) ?? "") as object;
    expect(plain).toMatchObject({ modes: ["MODE1"] });

    const handler = async (): Promise<{ answer: string }> => ({ answer: "" });
    const complete = createSdk({ discovery: { converseEndpoint: { handler } } });
    complete.registerTask({ name: "export", description: "", handler: vi.fn() });
    expect(
      JSON.parse((await read(complete, "/.well-known/agent.json")) ?? "") as object,
    ).toMatchObject({
      modes: ["MODE1", "MODE2", "MODE3"],
      endpoints: {
        converse: "https://shop.example/agent/converse",
        task: "https://shop.example/agent/tasks",
      },
    });

    const withoutTools = createSdk({
      discovery: { converseEndpoint: { handler } },
      tools: { enabled: false },
    });
    expect(
      JSON.parse((await read(withoutTools, "/.well-known/agent.json")) ?? "") as object,
    ).toMatchObject({ modes: ["MODE1"] });
  });
});

describe("versioned tool definitions", () => {
  it("exist for every major version in use", async () => {
    const sdk = createSdk();
    sdk.registerTool({ tool: "searchProducts", description: "Old", version: "1.4.0" }, vi.fn());
    expect(await read(sdk, "/.well-known/agent-tools/v1.json")).toContain('"version": "1.4.0"');
    expect(await read(sdk, "/.well-known/agent-tools/v2.json")).toContain('"version": "2.1.0"');
    expect(await read(sdk, "/.well-known/agent-tools/v3.json")).toBeNull();
  });
});

describe("access", () => {
  it("is open to people, but only for reading", async () => {
    expect((await createSdk().process(browserRequest("/llms.txt"))).earlyResponse?.status).toBe(
      200,
    );
    const post = agentRequest("/llms.txt", { method: "POST" });
    expect((await createSdk().process(post)).earlyResponse).toBeNull();
  });
});
