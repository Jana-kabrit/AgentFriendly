import { matchesAnyPattern } from "../access/path-patterns.js";

import { BUILT_IN_PII_PATTERNS } from "./pii-patterns.js";

import type { PiiPattern } from "./pii-patterns.js";
import type { AgentContext } from "../types/agent-context.js";
import type { PrivacyConfig } from "../types/config.js";

/**
 * Layer 5 — PII Masker
 *
 * Replaces personal data with placeholders such as [EMAIL] before a response is sent to an
 * agent. Masking is one-way: the original value cannot be recovered from the output.
 *
 * A delegation token (Layer 8) can lift masking for one kind of data with a scope such as
 * `reveal:email`, where the part after the colon is a pattern name or a JSON field path.
 */

const REVEAL_SCOPE_PREFIX = "reveal:";
const REDACTED = "[REDACTED]";

/** Whether responses for this request have to be masked. */
export function shouldMaskPii(context: AgentContext, config: PrivacyConfig): boolean {
  return (
    config.enabled === true &&
    context.isAgent &&
    matchesAnyPattern(context.path, config.applyToRoutes ?? ["**"]) &&
    !matchesAnyPattern(context.path, config.excludeRoutes ?? [])
  );
}

/**
 * Mask all PII in a text. Returns the text unchanged when masking is disabled.
 *
 * @param context - When given, data that the request's delegation token reveals is kept
 */
export function maskTextContent(
  text: string,
  config: PrivacyConfig,
  context?: AgentContext,
): string {
  if (!config.enabled) return text;
  const revealed = revealedNames(context);

  return allPatterns(config)
    .filter(({ name }) => !revealed.has(name))
    .reduce(
      (masked, { pattern, placeholder, isPii }) =>
        masked.replace(pattern, (match) => (isPii && !isPii(match) ? match : placeholder)),
      text,
    );
}

/** Built-in patterns plus the site's own, which are made global so that every match is masked. */
function allPatterns(config: PrivacyConfig): readonly PiiPattern[] {
  const customPatterns = (config.additionalPatterns ?? []).map((pattern, index) => ({
    name: `custom-${index}`,
    pattern: pattern.global ? pattern : new RegExp(pattern.source, `${pattern.flags}g`),
    placeholder: REDACTED,
  }));
  return [...customPatterns, ...BUILT_IN_PII_PATTERNS];
}

/** A string literal in JSON text, with the colon that follows it if it is a key. */
const JSON_STRING_LITERAL = /"(?:[^"\\]|\\.)*"(\s*:)?/g;

/**
 * Mask PII in the string values of a JSON document. Works on the text itself, so that
 * keys, formatting and large numbers come out exactly as they went in.
 */
export function maskJsonText(json: string, config: PrivacyConfig, context?: AgentContext): string {
  if (!config.enabled) return json;
  if (!isJson(json)) return maskTextContent(json, config, context);
  return json.replace(JSON_STRING_LITERAL, (literal, colon: string | undefined) => {
    if (colon !== undefined) return literal;
    const value = JSON.parse(literal) as string;
    const masked = maskTextContent(value, config, context);
    return masked === value ? literal : JSON.stringify(masked);
  });
}

function isJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Mask specific fields of a JSON value, whatever they contain. Used for the `piiFields` of
 * a tool. Does not change the original.
 *
 * Field paths use dots, and reach into arrays without extra syntax:
 * - "email"      → value.email
 * - "users.email" → the email of every element of value.users
 */
export function maskJsonFields<Value>(
  value: Value,
  piiFields: readonly string[],
  context: AgentContext,
): Value {
  const revealed = revealedNames(context);
  return piiFields
    .filter((fieldPath) => !revealed.has(fieldPath))
    .reduce((masked, fieldPath) => maskFieldPath(masked, fieldPath.split(".")) as Value, value);
}

function maskFieldPath(value: unknown, [fieldName, ...remainingPath]: string[]): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => maskFieldPath(item, [fieldName ?? "", ...remainingPath]));
  }
  if (value === null || typeof value !== "object" || !fieldName || !(fieldName in value)) {
    return value;
  }
  const fieldValue = (value as Record<string, unknown>)[fieldName];
  return {
    ...value,
    [fieldName]: remainingPath.length === 0 ? REDACTED : maskFieldPath(fieldValue, remainingPath),
  };
}

function revealedNames(context: AgentContext | undefined): ReadonlySet<string> {
  const scopes = context?.tenantContext?.grantedScopes ?? [];
  return new Set(
    scopes
      .filter((scope) => scope.startsWith(REVEAL_SCOPE_PREFIX))
      .map((scope) => scope.slice(REVEAL_SCOPE_PREFIX.length)),
  );
}
