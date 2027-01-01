/**
 * `agentfriendly preview <url>` — shows what an agent receives from a page.
 */
import { divider, header, info, label, success, warn } from "../utils/output.js";

import { AGENT_USER_AGENT, fetchPage, parseUrl } from "./agent-request.js";

export interface PreviewOptions {
  readonly url: string;
  /** User-Agent to send. Default: GPTBot's */
  readonly userAgent?: string | undefined;
  /** Accept header to send. Default: none in particular, as most agents do */
  readonly accept?: string | undefined;
}

const PREVIEW_LENGTH = 2000;
const INTERESTING_HEADERS = [
  "content-type",
  "x-markdown-tokens",
  "content-signal",
  "cache-control",
  "vary",
  "x-agentfriendly-tier",
  "x-agentfriendly-signals",
];

/** Returns whether the page could be fetched. */
export async function runPreview(options: PreviewOptions): Promise<boolean> {
  const url = parseUrl(options.url).href;
  const headers = {
    "user-agent": options.userAgent ?? AGENT_USER_AGENT,
    accept: options.accept ?? "*/*",
  };

  header(`Agent Preview: ${url}`);
  divider();
  label("User-Agent", headers["user-agent"]);
  label("Accept", headers.accept);
  divider();

  const result = await fetchPage(url, headers);
  if ("error" in result) {
    warn(`Could not fetch the page: ${result.error}`);
    return false;
  }

  const { response, body } = result;
  label("HTTP status", String(response.status));
  for (const name of INTERESTING_HEADERS) {
    const value = response.headers.get(name);
    if (value !== null) label(name, value);
  }
  divider();

  describeOutcome(response);
  divider();
  console.log(body.slice(0, PREVIEW_LENGTH));
  if (body.length > PREVIEW_LENGTH) {
    info(`${body.length - PREVIEW_LENGTH} more characters`);
  }
  divider();
  return true;
}

function describeOutcome({ status, headers }: Response): void {
  if (status === 402) warn("Agents have to pay for this page.");
  else if (status === 403) warn("This agent may not access this page.");
  else if (status === 429) warn("This agent has reached the rate limit.");
  else if (/^text\/markdown/.test(headers.get("content-type") ?? "")) {
    success("The site serves markdown to this agent.");
  } else {
    warn("The site serves this agent the same content type as a browser.");
  }
}
