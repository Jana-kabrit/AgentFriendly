import { gfm } from "@joplin/turndown-plugin-gfm";
import domino from "@mixmark-io/domino";
import TurndownService from "turndown";

/**
 * Layer 2 — HTML to Markdown Converter
 *
 * Removes page furniture (navigation, banners, scripts), keeps the main content, and
 * converts it with Turndown. The DOM comes from domino, which is plain JavaScript, so the
 * same code runs in Node.js, the Edge Runtime and Cloudflare Workers.
 */

/** The result of converting HTML to markdown. */
export interface MarkdownConversionResult {
  /** The markdown document, including front matter if the page has a title or description. */
  readonly markdown: string;
  /** Title of the page, or an empty string. */
  readonly title: string;
  /** Estimated token count, sent as `x-markdown-tokens`. */
  readonly estimatedTokens: number;
}

/**
 * Longest HTML document the converter accepts, in characters. Conversion blocks the event
 * loop: for less than a second for an ordinary page of this size, but for longer if one list
 * has tens of thousands of items. Larger pages are served as HTML instead.
 */
export const MAX_HTML_LENGTH = 1_000_000;

/** Elements that are page furniture by definition or by a specific class name. */
const NOISE_SELECTORS = [
  "script",
  "style",
  "noscript",
  "template",
  "iframe",
  "object",
  "embed",
  "svg",
  "nav",
  "footer",
  "aside",
  "[role='navigation']",
  "[role='dialog']",
  "[aria-hidden='true']",
  ".sidebar",
  ".navigation",
  ".nav",
  ".ads",
  ".advertisement",
  ".modal",
  ".print-only",
  ".share-buttons",
  ".related-posts",
  ".recommendations",
];

/**
 * Substring selectors that usually hit a banner or widget, but sometimes hit a wrapper
 * around the whole page, as in `<div id="app" class="cookie-consent-open">`.
 */
const BROAD_NOISE_SELECTORS = [
  "[class*='cookie']",
  "[id*='cookie']",
  "[class*='consent']",
  "[class*='social']",
];

const markdownConverter = createMarkdownConverter();

function createMarkdownConverter(): TurndownService {
  const service = new TurndownService({
    headingStyle: "atx",
    bulletListMarker: "-",
    codeBlockStyle: "fenced",
    emDelimiter: "*",
    hr: "---",
  });
  service.use(gfm);
  // Turndown only fences <pre><code>; a bare <pre> would lose its line breaks.
  service.addRule("bare-preformatted-text", {
    filter: (node) => node.nodeName === "PRE" && node.firstChild?.nodeName !== "CODE",
    replacement: (_content, node) =>
      `\n\n\`\`\`\n${(node.textContent ?? "").trimEnd()}\n\`\`\`\n\n`,
  });
  // Turndown pads list markers to four characters, and counts the items before each item,
  // which takes long for a long list.
  service.addRule("list-item", {
    filter: "li",
    replacement: (content, node) => {
      const isOrdered = node.parentNode?.nodeName === "OL";
      const marker = isOrdered ? `${(node as HTMLElement).getAttribute("value") ?? 1}. ` : "- ";
      const indentation = " ".repeat(marker.length);
      return `${marker}${content.trim().replace(/\n(?!\n)/g, `\n${indentation}`)}\n`;
    },
  });
  return service;
}

/** Estimate the token count of a text, at about 4 characters per token. */
export function estimateTokenCount(text: string): number {
  return Math.ceil(text.length / 4);
}

/**
 * Convert an HTML page to markdown.
 *
 * @param html - The HTML document
 * @param pageUrl - Absolute URL of the page, used to make links absolute
 * @param additionalStripSelectors - Extra CSS selectors to remove before converting
 * @throws If the document is longer than {@link MAX_HTML_LENGTH} or a selector is invalid
 */
export function htmlToMarkdown(
  html: string,
  pageUrl: string,
  additionalStripSelectors: readonly string[] = [],
): MarkdownConversionResult {
  if (html.length > MAX_HTML_LENGTH) {
    throw new RangeError(`HTML document is longer than ${MAX_HTML_LENGTH} characters`);
  }

  const document = domino.createDocument(html);
  // Not document.title, which would also find the <title> of an inline SVG.
  const title = document.querySelector("head > title")?.textContent?.trim() ?? "";
  const description =
    document.querySelector("meta[name='description']")?.getAttribute("content")?.trim() ?? "";

  removeNoise(document, additionalStripSelectors);
  makeLinksAbsolute(document, pageUrl);
  numberListItems(document);

  const content =
    document.querySelector<HTMLElement>("main") ?? onlyArticle(document) ?? document.body;
  const body = markdownConverter.turndown(content).trim();
  const markdown = `${frontMatter({ title, description })}${body}\n`;

  return { markdown, title, estimatedTokens: estimateTokenCount(markdown) };
}

/**
 * All elements that match a selector, as an array. For simple selectors domino returns a
 * live list, which is not iterable and changes while elements are being removed.
 */
function selectAll(document: Document, selector: string): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>(selector));
}

function removeNoise(document: Document, additionalSelectors: readonly string[]): void {
  removeUnlessItHolds(document, NOISE_SELECTORS, "main");
  removeUnlessItHolds(document, BROAD_NOISE_SELECTORS, "main, article, h1");
  // The site owner chose these for this site, so they apply without exceptions.
  for (const selector of additionalSelectors) {
    for (const element of selectAll(document, selector)) element.remove();
  }
}

/** Remove matching elements, except the page itself and elements that hold its content. */
function removeUnlessItHolds(
  document: Document,
  selectors: readonly string[],
  contentSelector: string,
): void {
  for (const element of selectAll(document, selectors.join(", "))) {
    const isContent =
      element.matches(`html, body, ${contentSelector}`) ||
      element.querySelector(contentSelector) !== null;
    if (!isContent) element.remove();
  }
}

/** Agents read the text away from the page, where a relative link leads nowhere. */
function makeLinksAbsolute(document: Document, pageUrl: string): void {
  const baseUrl = document.querySelector("base[href]")?.getAttribute("href") ?? "";
  const resolvedBase = URL.canParse(baseUrl, pageUrl) ? new URL(baseUrl, pageUrl).href : pageUrl;

  for (const [selector, attribute] of [
    ["a[href]", "href"],
    ["img[src]", "src"],
  ] as const) {
    for (const element of selectAll(document, selector)) {
      const value = element.getAttribute(attribute) ?? "";
      if (URL.canParse(value, resolvedBase)) {
        element.setAttribute(attribute, new URL(value, resolvedBase).href);
      }
    }
  }
}

/** Write the number of each item of an ordered list into its "value" attribute. */
function numberListItems(document: Document): void {
  for (const list of selectAll(document, "ol")) {
    let number = Number.parseInt(list.getAttribute("start") ?? "1", 10) || 1;
    for (let item = list.firstElementChild; item; item = item.nextElementSibling) {
      if (item.nodeName === "LI") item.setAttribute("value", String(number++));
    }
  }
}

/** The article, if the page has exactly one. A list page has many, and all of them matter. */
function onlyArticle(document: Document): HTMLElement | null {
  const articles = selectAll(document, "article");
  return articles.length === 1 ? (articles[0] ?? null) : null;
}

/** YAML front matter with the fields that have a value. JSON strings are valid YAML strings. */
function frontMatter(fields: Readonly<Record<string, string>>): string {
  const lines = Object.entries(fields)
    .filter(([, value]) => value !== "")
    .map(([name, value]) => `${name}: ${JSON.stringify(value)}`);
  return lines.length === 0 ? "" : `---\n${lines.join("\n")}\n---\n\n`;
}
