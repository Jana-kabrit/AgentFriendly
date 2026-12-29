import { describe, expect, it } from "vitest";

import { generateRobotsTxtAiSection } from "../../src/access/robots-txt.js";

const rulesOf = (text: string): string[] =>
  text.split("\n").filter((line) => /^(?:Allow|Disallow):/.test(line));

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

  it("translates denied path patterns to robots.txt rules", () => {
    const text = generateRobotsTxtAiSection({
      deny: ["/admin/**", "/**/private/*", "/billing"],
      agentTypes: { "search-bot": "allow-public" },
    });
    expect(rulesOf(text)).toEqual([
      "Disallow: /admin$",
      "Disallow: /admin?",
      "Disallow: /admin/",
      "Disallow: /*/private/",
      "Disallow: /billing$",
      "Disallow: /billing?",
    ]);
  });

  it("keeps crawlers with allow-public to the allowed paths", () => {
    const text = generateRobotsTxtAiSection({
      allow: ["/docs/**", "/"],
      deny: ["/admin/**"],
      agentTypes: { "training-crawler": "allow-public" },
    });
    expect(rulesOf(text)).toEqual([
      "Allow: /docs$",
      "Allow: /docs?",
      "Allow: /docs/",
      "Allow: /$",
      "Allow: /?",
      "Disallow: /",
    ]);
  });

  it("lists exceptions to denied paths", () => {
    const text = generateRobotsTxtAiSection({
      allow: ["/admin/help*"],
      deny: ["/**"],
      agentTypes: { "search-bot": "allow-all" },
    });
    expect(rulesOf(text)).toEqual(["Allow: /admin/help", "Disallow: /"]);
  });

  it("allows everything if there is no rule", () => {
    const text = generateRobotsTxtAiSection({ agentTypes: { "search-bot": "allow-public" } });
    expect(rulesOf(text)).toEqual(["Allow: /"]);
  });

  it("adds a Content-Signal line on request", () => {
    expect(generateRobotsTxtAiSection({}, { "ai-train": false })).toContain(
      "User-agent: *\nContent-Signal: ai-train=no, ai-input=yes, search=yes\n",
    );
    expect(generateRobotsTxtAiSection({})).not.toContain("User-agent");
  });
});
