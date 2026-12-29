import { describe, it, expect } from "vitest";

import { maskTextContent, maskJsonFields } from "../../src/privacy/masker.js";
import { makeContext } from "../support.js";

import type { AgentContext } from "../../src/types/agent-context.js";
import type { PrivacyConfig } from "../../src/types/config.js";

const baseConfig: PrivacyConfig = { enabled: true };

const contextWithScopes = (grantedScopes: string[] = []): AgentContext =>
  makeContext({
    tenantContext: {
      tenantId: "t1",
      userId: "u1",
      sessionId: "s1",
      grantedScopes,
      expiresAt: "2030-01-01T00:00:00.000Z",
    },
  });

describe("maskTextContent", () => {
  it("masks email addresses", () => {
    const result = maskTextContent("Contact user@example.com for support", baseConfig);
    expect(result).not.toContain("user@example.com");
    expect(result).toContain("[EMAIL]");
  });

  it("masks US phone numbers", () => {
    const result = maskTextContent("Call 555-123-4567 for help", baseConfig);
    expect(result).toContain("[PHONE]");
    expect(result).not.toContain("555-123-4567");
  });

  it("does not mask when privacy is disabled", () => {
    const result = maskTextContent("user@example.com", { enabled: false });
    expect(result).toBe("user@example.com");
  });

  it("applies additional custom patterns", () => {
    const config: PrivacyConfig = {
      enabled: true,
      additionalPatterns: [/EMPLOYEE-\d{4}/gi],
    };
    const result = maskTextContent("Contact EMPLOYEE-1234 for details", config);
    expect(result).not.toContain("EMPLOYEE-1234");
    expect(result).toContain("[REDACTED]");
  });

  it("masks IPv4 addresses", () => {
    const result = maskTextContent("Server at 192.168.1.100 is down", baseConfig);
    expect(result).toContain("[IP_ADDRESS]");
  });
});

describe("maskJsonFields", () => {
  it("masks top-level fields by name", () => {
    const obj = { name: "Alice", email: "alice@example.com", role: "admin" };
    const result = maskJsonFields(obj, ["email"], contextWithScopes());
    expect(result["email"]).toBe("[REDACTED]");
    expect(result["name"]).toBe("Alice");
    expect(result["role"]).toBe("admin");
  });

  it("masks nested fields using dot notation", () => {
    const obj = { user: { name: "Bob", email: "bob@example.com" } };
    const result = maskJsonFields(obj, ["user.email"], contextWithScopes()) as typeof obj;
    expect(result.user.email).toBe("[REDACTED]");
    expect(result.user.name).toBe("Bob");
  });

  it("does not mutate the original object", () => {
    const obj = { email: "original@example.com" };
    maskJsonFields(obj, ["email"], contextWithScopes());
    expect(obj.email).toBe("original@example.com");
  });

  it("skips fields that do not exist", () => {
    const obj = { name: "Charlie" };
    const result = maskJsonFields(obj, ["email", "phone"], contextWithScopes());
    expect(result["name"]).toBe("Charlie");
    expect(Object.keys(result)).toEqual(["name"]);
  });

  it("unmasks fields when tenant scope includes reveal: prefix", () => {
    const obj = { email: "dave@example.com", name: "Dave" };
    const ctxWithScope = contextWithScopes(["reveal:email"]);
    const result = maskJsonFields(obj, ["email"], ctxWithScope);
    expect(result["email"]).toBe("dave@example.com"); // unmasked due to scope
  });
});

describe("robustness", () => {
  const config = { enabled: true };

  it("masks every match of a custom pattern, also without the global flag", () => {
    const additionalPatterns = [/emp-\d{4}/i];
    expect(maskTextContent("emp-1234 and EMP-5678", { ...config, additionalPatterns })).toBe(
      "[REDACTED] and [REDACTED]",
    );
  });

  it("keeps what a delegation token reveals, and nothing else", () => {
    const context = contextWithScopes(["reveal:email", "read:orders"]);
    expect(maskTextContent("a@b.io 123-45-6789", config, context)).toBe("a@b.io [SSN]");
  });

  it.each([
    ["letters", "a".repeat(500_000)],
    ["digits", "1".repeat(500_000)],
    ["digits and dashes", "1-".repeat(250_000)],
    ["dots", "a.".repeat(250_000)],
    ["an unfinished address", `${"a".repeat(250_000)}@${"b.".repeat(125_000)}`],
    ["at signs", "a@".repeat(250_000)],
    ["plus signs", "+1 ".repeat(150_000)],
    ["birth words", "born on ".repeat(60_000)],
  ])("stays fast on a long run of %s", (_label, text) => {
    const startedAt = performance.now();
    maskTextContent(text, config);
    expect(performance.now() - startedAt).toBeLessThan(1000);
  });
});
