/** Requests that the commands send as an agent or as a person. */

export const AGENT_USER_AGENT =
  "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.3; +https://openai.com/gptbot)";

/** What a browser sends when somebody opens a page. */
export const BROWSER_HEADERS = {
  "user-agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36",
  accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "accept-language": "en-US,en;q=0.9",
  "sec-fetch-site": "none",
  "sec-fetch-mode": "navigate",
} as const;

const REQUEST_TIMEOUT_MS = 10_000;

/** A response with its body, or the reason why there is none. */
export type FetchResult =
  | { readonly response: Response; readonly body: string }
  | { readonly error: string };

export async function fetchPage(
  url: string,
  headers: Readonly<Record<string, string>>,
): Promise<FetchResult> {
  try {
    const signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    const response = await fetch(url, { headers, signal });
    return { response, body: await response.text() };
  } catch (error) {
    const { message, cause } = error as Error;
    return { error: cause instanceof Error ? cause.message || message : message };
  }
}

/** Accept "example.com" and "localhost:3000" as well as a full URL. */
export function parseUrl(value: string): URL {
  const isLocal = /^(?:localhost|127\.|\[::1\])/i.test(value);
  const url = /^https?:\/\//i.test(value) ? value : `${isLocal ? "http" : "https"}://${value}`;
  if (!URL.canParse(url)) throw new Error(`"${value}" is not a URL`);
  return new URL(url);
}
