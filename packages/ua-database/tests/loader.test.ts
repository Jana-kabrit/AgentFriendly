import { readFileSync } from "node:fs";

import { describe, it, expect } from "vitest";

import { AGENT_DATABASE } from "../src/data.js";
import {
  matchUserAgent,
  getAllAgents,
  getDatabaseVersion,
  getAgentsByCategory,
} from "../src/index.js";

interface UserAgentFixtures {
  agents: Array<{ userAgent: string; agentName: string }>;
  traditionalCrawlers: Array<{ userAgent: string; agentName: string }>;
  noMatch: Array<{ label: string; userAgent: string }>;
}

function readJson(relativePath: string): unknown {
  return JSON.parse(readFileSync(new URL(relativePath, import.meta.url), "utf-8"));
}

const fixtures = readJson("../../../conformance/user-agents.json") as UserAgentFixtures;

describe("matchUserAgent on real-world user agents", () => {
  it.each(fixtures.agents)("recognises $agentName in $userAgent", ({ userAgent, agentName }) => {
    const match = matchUserAgent(userAgent);
    expect(match?.entry.agentName).toBe(agentName);
    expect(match?.entry.category).not.toBe("traditional-crawler");
  });

  it.each(fixtures.traditionalCrawlers)(
    "treats $agentName as a traditional crawler in $userAgent",
    ({ userAgent, agentName }) => {
      const match = matchUserAgent(userAgent);
      expect(match?.entry.agentName).toBe(agentName);
      expect(match?.entry.category).toBe("traditional-crawler");
    },
  );

  it.each(fixtures.noMatch)("has no entry for $label", ({ userAgent }) => {
    expect(matchUserAgent(userAgent)).toBeNull();
  });
});

describe("matchUserAgent rules", () => {
  it("ignores case", () => {
    expect(matchUserAgent("gptbot/1.0")?.entry.agentName).toBe("GPTBot");
  });

  it("prefers the longest matching token", () => {
    expect(matchUserAgent("Applebot-Extended")?.entry.agentName).toBe("Applebot-Extended");
    expect(matchUserAgent("Applebot/0.3")?.entry.agentName).toBe("Applebot");
  });

  it("finds a token after a joined occurrence of the same word", () => {
    expect(matchUserAgent("NotGPTBot GPTBot/1.0")?.entry.agentName).toBe("GPTBot");
  });

  it("recognises VS Code's fetch tool only when both tokens are present", () => {
    const vsCode =
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Code/1.110.0 Chrome/142.0.0.0 Electron/39.0.0 Safari/537.36";
    expect(matchUserAgent(vsCode)).toMatchObject({
      entry: { agentName: "GitHub Copilot" },
      confidence: "medium",
    });
    expect(matchUserAgent("MyApp Code/1.110.0")).toBeNull();
  });

  it("reports high confidence for a distinctive token", () => {
    expect(matchUserAgent("GPTBot/1.0")?.confidence).toBe("high");
  });
});

describe("database contents", () => {
  it("every entry can be matched by its own pattern", () => {
    for (const agent of getAllAgents().filter((entry) => entry.matchType === "token")) {
      expect(matchUserAgent(agent.pattern)?.entry.agentName).toBe(agent.agentName);
    }
  });

  it("has no duplicate patterns", () => {
    const patterns = getAllAgents().map((agent) => agent.pattern.toLowerCase());
    expect(new Set(patterns).size).toBe(patterns.length);
  });

  it("filters by category", () => {
    const crawlers = getAgentsByCategory("training-crawler");
    expect(crawlers.map((agent) => agent.agentName)).toContain("GPTBot");
    expect(crawlers.every((agent) => agent.category === "training-crawler")).toBe(true);
  });

  it("exposes a semver version", () => {
    expect(getDatabaseVersion()).toMatch(/^\d+\.\d+\.\d+$/);
  });
});

describe("generated copies", () => {
  it("src/data.ts matches data/agents.json (run `pnpm sync` if this fails)", () => {
    expect(AGENT_DATABASE).toEqual(readJson("../data/agents.json"));
  });
});
