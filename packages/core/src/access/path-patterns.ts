import picomatch from "picomatch/posix.js";

import { normalizePath } from "../request.js";

/**
 * Glob matching for request paths, shared by every layer that has path rules.
 *
 * - `*` matches within one path segment, `**` matches any depth
 * - `/admin/**` also covers `/admin` itself
 * - matching ignores case and includes dotfiles, because a rule that is too strict is
 *   a nuisance while a rule that can be bypassed is a security hole
 */
const compiledPatterns = new Map<string, (path: string) => boolean>();

function compile(pattern: string): (path: string) => boolean {
  const existing = compiledPatterns.get(pattern);
  if (existing) return existing;
  const matcher = picomatch(pattern, { dot: true, nocase: true });
  compiledPatterns.set(pattern, matcher);
  return matcher;
}

/** Whether a request path matches at least one of the patterns. */
export function matchesAnyPattern(path: string, patterns: readonly string[]): boolean {
  if (patterns.length === 0) return false;
  const normalizedPath = normalizePath(path);
  return patterns.some((pattern) => compile(pattern)(normalizedPath));
}
