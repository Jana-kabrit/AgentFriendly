/**
 * `agentfriendly validate <url>` — checks how a running site treats agents and people.
 */
import { divider, error as printError, header, success, warn } from "../utils/output.js";

import { AGENT_USER_AGENT, BROWSER_HEADERS, fetchPage, parseUrl } from "./agent-request.js";

import type { FetchResult } from "./agent-request.js";

export interface CheckResult {
  readonly name: string;
  /** "optional" marks something that is missing but not required. */
  readonly outcome: "passed" | "failed" | "optional";
  readonly detail: string;
}

/** Returns whether all required checks passed. */
export async function runValidate(options: { readonly url: string }): Promise<boolean> {
  const url = parseUrl(options.url);
  header(`Validating: ${url.href}`);
  divider();

  const results = await checkSite(url);
  for (const { name, outcome, detail } of results) {
    const print = { passed: success, failed: printError, optional: warn }[outcome];
    print(`${name}: ${detail}`);
  }

  const failures = results.filter(({ outcome }) => outcome === "failed").length;
  divider();
  if (failures === 0) success("All required checks passed.");
  else printError(`${failures} of ${results.length} checks failed.`);
  divider();
  return failures === 0;
}

/** Run all checks against a page. Discovery files are looked up at the root of its site. */
export async function checkSite(pageUrl: URL): Promise<CheckResult[]> {
  const agentHeaders = { "user-agent": AGENT_USER_AGENT, accept: "*/*" };
  const fetchFile = (path: string): Promise<FetchResult> =>
    fetchPage(new URL(path, pageUrl).href, agentHeaders);

  const [forAgent, onRequest, forPerson, llmsTxt, manifest, tools, robotsTxt] = await Promise.all([
    fetchPage(pageUrl.href, agentHeaders),
    fetchPage(pageUrl.href, { ...BROWSER_HEADERS, accept: "text/markdown" }),
    fetchPage(pageUrl.href, BROWSER_HEADERS),
    fetchFile("/llms.txt"),
    fetchFile("/.well-known/agent.json"),
    fetchFile("/.well-known/agent-tools.json"),
    fetchFile("/robots.txt"),
  ]);

  return [
    checkContentType("Page for a person", forPerson, "text/html", "failed"),
    checkKnownAgent(forAgent),
    checkRequestForMarkdown(onRequest),
    checkCaching(onRequest),
    checkLlmsTxt(llmsTxt),
    checkJson("/.well-known/agent.json", manifest, ["ahp", "modes", "name"]),
    checkJson("/.well-known/agent-tools.json", tools, ["tools"]),
    checkContentType("/robots.txt", robotsTxt, "text/plain", "optional"),
  ];
}

function problemWith(result: FetchResult): string | null {
  if ("error" in result) return result.error;
  return result.response.ok ? null : `HTTP ${result.response.status}`;
}

function checkContentType(
  name: string,
  result: FetchResult,
  expected: string,
  outcomeIfWrong: "failed" | "optional",
): CheckResult {
  const problem = problemWith(result);
  if (problem !== null) return { name, outcome: outcomeIfWrong, detail: problem };
  const contentType = "response" in result ? result.response.headers.get("content-type") : null;
  return contentType?.startsWith(expected)
    ? { name, outcome: "passed", detail: contentType }
    : {
        name,
        outcome: outcomeIfWrong,
        detail: `${contentType ?? "no content type"}, expected ${expected}`,
      };
}

/** Answers that a site owner chooses on purpose: rules, prices and rate limits for agents. */
const REFUSALS: Readonly<Record<number, string>> = {
  402: "agents have to pay (HTTP 402)",
  403: "this agent is not allowed (HTTP 403)",
  429: "the rate limit is reached (HTTP 429)",
};

function describeRefusal(result: FetchResult): string | null {
  return "response" in result ? (REFUSALS[result.response.status] ?? null) : null;
}

/** Whether an agent gets markdown without asking for it is up to the site. */
function checkKnownAgent(result: FetchResult): CheckResult {
  const name = "Page for a known agent";
  const refusal = describeRefusal(result);
  if (refusal !== null) return { name, outcome: "optional", detail: refusal };
  const check = checkContentType(name, result, "text/markdown", "failed");
  const isHtml = problemWith(result) === null && check.detail.startsWith("text/html");
  return isHtml ? { ...check, outcome: "optional" } : check;
}

/** Every site that uses the SDK answers this with markdown, unless it refuses the client. */
function checkRequestForMarkdown(result: FetchResult): CheckResult {
  const name = "Page for Accept: text/markdown";
  const refusal = describeRefusal(result);
  return refusal === null
    ? checkContentType(name, result, "text/markdown", "failed")
    : { name, outcome: "optional", detail: refusal };
}

/** Markdown in a shared cache would be served to people, because many caches ignore Vary. */
function checkCaching(result: FetchResult): CheckResult {
  const name = "Markdown stays out of shared caches";
  if (
    "error" in result ||
    !result.response.headers.get("content-type")?.startsWith("text/markdown")
  ) {
    return { name, outcome: "optional", detail: "no markdown to check" };
  }
  const cacheControl = result.response.headers.get("cache-control") ?? "";
  return /\b(?:private|no-store)\b/.test(cacheControl)
    ? { name, outcome: "passed", detail: cacheControl }
    : {
        name,
        outcome: "failed",
        detail: `Cache-Control is "${cacheControl}", expected private or no-store`,
      };
}

function checkLlmsTxt(result: FetchResult): CheckResult {
  const name = "/llms.txt";
  const problem = problemWith(result);
  if (problem !== null || !("body" in result)) {
    return { name, outcome: "optional", detail: problem ?? "not found" };
  }
  return /^\uFEFF?# \S/.test(result.body)
    ? { name, outcome: "passed", detail: "starts with a title" }
    : { name, outcome: "failed", detail: 'has to start with a "# Title" line' };
}

function checkJson(
  name: string,
  result: FetchResult,
  requiredFields: readonly string[],
): CheckResult {
  const problem = problemWith(result);
  if (problem !== null || !("body" in result)) {
    return { name, outcome: "optional", detail: problem ?? "not found" };
  }
  try {
    const document = JSON.parse(result.body) as Record<string, unknown>;
    const missing = requiredFields.filter((field) => !(field in document));
    return missing.length === 0
      ? { name, outcome: "passed", detail: "valid" }
      : { name, outcome: "failed", detail: `missing ${missing.join(", ")}` };
  } catch {
    return { name, outcome: "failed", detail: "not valid JSON" };
  }
}
