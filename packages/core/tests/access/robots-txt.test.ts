import { describe, expect, it } from "vitest";

import { generateRobotsTxtAiSection } from "../../src/access/robots-txt.js";

describe("generateRobotsTxtAiSection", () => {
  it("lists every agent of a category from the database", () => {
    const text = generateRobotsTxtAiSection({ agentTypes: { "training-crawler": "deny-all" } });
    for (const token of ["GPTBot", "ClaudeBot", "Google-Extended", "CCBot"]) {
      expect(text).toContain(`User-agent: ${token}\n`);
    }
    expect(text).toContain("Disallow: /\n");
    expect(text).not.toContain("PerplexityBot");
  });

  it("never restricts search engines", () => {
    const text = generateRobotsTxtAiSection({
      agentTypes: {
        "training-crawler": "deny-all",
        "search-bot": "deny-all",
        "interactive-agent": "deny-all",
        "browser-agent": "deny-all",
      },
    });
    expect(text).not.toMatch(/^User-agent: (Googlebot|bingbot|Applebot)$/im);
  });

  it("translates denied path patterns to robots.txt prefixes", () => {
    const text = generateRobotsTxtAiSection({
      deny: ["/admin/**", "/**/private/*", "/billing"],
      agentTypes: { "search-bot": "allow-public" },
    });
    expect(text).toContain("Disallow: /admin/\nDisallow: /*/private/\nDisallow: /billing\n");
  });

  it("adds a Content-Signal line on request", () => {
    expect(generateRobotsTxtAiSection({}, { "ai-train": false })).toContain(
      "User-agent: *\nContent-Signal: ai-train=no, ai-input=yes, search=yes\n",
    );
    expect(generateRobotsTxtAiSection({})).not.toContain("User-agent");
  });
});
