import { describe, expect, it } from "vitest";

import { resolveConfig } from "../../src/config.js";
import { AgentFriendlyMiddleware } from "../../src/middleware.js";

import type { AgentFriendlyConfig } from "../../src/types/config.js";

describe("defaults", () => {
  it("are complete and turn on nothing that needs a decision", () => {
    expect(resolveConfig()).toMatchObject({
      debug: false,
      detection: { proactiveMarkdown: "known", headerHeuristics: true },
      content: { markdown: true, signals: { "ai-train": false, "ai-input": true, search: true } },
      privacy: { enabled: false },
      monetization: { enabled: false },
      multiTenancy: { enabled: false },
    });
  });

  it("survive partial sections and explicit undefined", () => {
    const config = {
      content: { signals: { "ai-train": true }, markdown: undefined },
    } as unknown as AgentFriendlyConfig;
    expect(resolveConfig(config).content).toMatchObject({
      markdown: true,
      signals: { "ai-train": true, "ai-input": true },
    });
  });

  it("keep an explicit false", () => {
    const config = resolveConfig({
      detection: { proactiveMarkdown: false, headerHeuristics: false },
    });
    expect(config.detection).toMatchObject({ proactiveMarkdown: false, headerHeuristics: false });
  });
});

describe("a configuration that cannot work is refused at startup", () => {
  it.each<[string, AgentFriendlyConfig]>([
    ["maxRequests", { access: { rateLimit: { maxRequests: 0 } } }],
    ["windowSeconds", { access: { rateLimit: { maxRequests: 1, windowSeconds: 0 } } }],
  ])("%s", (message, config) => {
    expect(() => new AgentFriendlyMiddleware(config)).toThrow(message);
  });

  it("unless the layer is switched off", () => {
    expect(() => resolveConfig({ monetization: { enabled: false } })).not.toThrow();
  });
});
