import { describe, expect, it, vi } from "vitest";

import agentFriendlyIntegration, {
  createAgentFriendlyMiddleware,
  getAgentContext,
} from "../src/index.js";

import type { APIContext } from "astro";

const PAGE = "<html><body><h1>Docs</h1></body></html>";
const AGENT = { "user-agent": "GPTBot/1.0" };

function createContext(path: string, headers: Record<string, string>): APIContext {
  return {
    request: new Request(`https://shop.example${path}`, { headers }),
    locals: {},
    get clientAddress(): string {
      throw new Error("clientAddress is not available in this adapter");
    },
  } as unknown as APIContext;
}

const renderPage = async (): Promise<Response> =>
  new Response(PAGE, { headers: { "content-type": "text/html" } });

describe("middleware", () => {
  it("converts pages and provides the context in both documented ways", async () => {
    const context = createContext("/docs", AGENT);
    let tierWhileRendering: string | undefined;
    const response = await createAgentFriendlyMiddleware()(context, () => {
      tierWhileRendering = getAgentContext()?.tier;
      return renderPage();
    });
    expect(await response.text()).toBe("# Docs\n");
    expect(tierWhileRendering).toBe("known-agent");
    expect(context.locals).toMatchObject({ agentFriendly: { tier: "known-agent" } });
  });

  it("applies rules to requests, but never to the build", async () => {
    const onRequest = createAgentFriendlyMiddleware({ access: { deny: ["/**"] } });
    expect((await onRequest(createContext("/admin", AGENT), renderPage)).status).toBe(403);
    const prerendered = await onRequest(createContext("/admin", {}), renderPage);
    expect(await prerendered.text()).toBe(PAGE);
  });
});

describe("integration", () => {
  function runSetup(integration: ReturnType<typeof agentFriendlyIntegration>): {
    addMiddleware: ReturnType<typeof vi.fn>;
    load: (id: string) => string | undefined;
  } {
    const addMiddleware = vi.fn();
    const updateConfig = vi.fn();
    const setup = integration.hooks["astro:config:setup"] as (options: object) => void;
    setup({ addMiddleware, updateConfig });
    const [{ vite }] = updateConfig.mock.calls[0] as [
      { vite: { plugins: Array<{ resolveId(id: string): string; load(id: string): string }> } },
    ];
    const [plugin] = vite.plugins;
    return { addMiddleware, load: (id) => plugin?.load(plugin.resolveId(id)) };
  }

  it("registers the middleware together with its configuration", () => {
    const { addMiddleware, load } = runSetup(agentFriendlyIntegration({ debug: true }));
    expect(addMiddleware).toHaveBeenCalledWith({
      entrypoint: "@agent-friendly/astro/entrypoint",
      order: "pre",
    });
    expect(load("virtual:agent-friendly/config")).toBe('export default {"debug":true};');
  });

  it("refuses options that would get lost", () => {
    const additionalPatterns = [/secret/];
    expect(() => agentFriendlyIntegration({ privacy: { additionalPatterns } })).toThrow(
      "config.privacy.additionalPatterns.0 cannot be set here",
    );
  });
});
