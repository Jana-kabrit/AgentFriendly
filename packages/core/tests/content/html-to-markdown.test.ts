import { describe, expect, it } from "vitest";

import { htmlToMarkdown, MAX_HTML_LENGTH } from "../../src/content/html-to-markdown.js";

const PAGE_URL = "https://shop.example/docs/intro";

/** Convert the inside of a <body> and return the markdown without front matter. */
function convertBody(body: string, stripSelectors: string[] = []): string {
  return htmlToMarkdown(`<html><body>${body}</body></html>`, PAGE_URL, stripSelectors).markdown;
}

describe("content", () => {
  it("keeps headings at their level, including an h1 that equals the title", () => {
    const html =
      "<html><head><title>Guide</title></head><body><h1>Guide</h1><h2>Setup</h2></body></html>";
    expect(htmlToMarkdown(html, PAGE_URL).markdown).toBe(
      '---\ntitle: "Guide"\n---\n\n# Guide\n\n## Setup\n',
    );
  });

  it("converts tables with alignment-safe cells", () => {
    const table =
      "<table><thead><tr><th>Plan</th><th>Price</th></tr></thead><tbody><tr><td>Pro</td><td>$20 | month</td></tr></tbody></table>";
    expect(convertBody(table)).toBe("| Plan | Price |\n| --- | --- |\n| Pro | $20 \\| month |\n");
  });

  it("converts nested and ordered lists", () => {
    const markdown = convertBody("<ul><li>one<ol><li>first</li><li>second</li></ol></li></ul>");
    expect(markdown).toMatch(/^- +one\n +1\. +first\n +2\. +second\n$/);
  });

  it("keeps the language, indentation and fences of code blocks", () => {
    const code = "function run() {\n    return `a`;\n}";
    expect(convertBody(`<pre><code class="language-js">${code}</code></pre>`)).toBe(
      `\`\`\`js\n${code}\n\`\`\`\n`,
    );
    expect(convertBody("<pre>line one\n  line two</pre>")).toBe("```\nline one\n  line two\n```\n");
  });

  it("does not let code that contains a fence end the block early", () => {
    const markdown = convertBody("<pre><code>```\ninner\n```</code></pre>");
    expect(markdown.startsWith("````")).toBe(true);
  });

  it("does not decode entities twice", () => {
    expect(convertBody("<p>Use &amp;lt;br&amp;gt; here</p>")).toBe("Use &lt;br&gt; here\n");
  });

  it("makes links and images absolute", () => {
    const markdown = convertBody(
      '<a href="../pricing">Pricing</a> <a href="#top">Top</a> <a href="mailto:a@b.io">Mail</a> <img src="/x.png" alt="X">',
    );
    expect(markdown).toContain("[Pricing](https://shop.example/pricing)");
    expect(markdown).toContain("[Top](https://shop.example/docs/intro#top)");
    expect(markdown).toContain("[Mail](mailto:a@b.io)");
    expect(markdown).toContain("![X](https://shop.example/x.png)");
  });

  it("resolves links against <base>", () => {
    const html = '<html><head><base href="/en/"></head><body><a href="faq">FAQ</a></body></html>';
    expect(htmlToMarkdown(html, PAGE_URL).markdown).toContain("(https://shop.example/en/faq)");
  });
});

describe("main content", () => {
  it("uses <main> when there is one", () => {
    expect(convertBody("<div>Outside</div><main><p>Inside</p></main>")).toBe("Inside\n");
  });

  it("uses a single <article>", () => {
    expect(convertBody("<div>Outside</div><article><p>Inside</p></article>")).toBe("Inside\n");
  });

  it("keeps every article of a list page", () => {
    const markdown = convertBody("<article>First</article><article>Second</article>");
    expect(markdown).toContain("First");
    expect(markdown).toContain("Second");
  });

  it("keeps a product grid, which article extractors tend to drop", () => {
    const products = Array.from({ length: 12 }, (_, index) => `<div><b>Item ${index}</b></div>`);
    const markdown = convertBody(`<h1>Shop</h1>${products.join("")}`);
    expect(markdown.match(/Item \d+/g)).toHaveLength(12);
  });
});

describe("page furniture", () => {
  it("is removed", () => {
    const markdown = convertBody(`
      <nav>Menu</nav><aside><article>Related</article></aside>
      <div class="cookie-banner">Accept cookies</div><div class="social-links">Follow us</div>
      <script>alert(1)</script><style>p{}</style><svg><title>Icon</title></svg>
      <div role="dialog">Subscribe</div><span aria-hidden="true">★</span>
      <h1>Title</h1><footer>Imprint</footer>`);
    expect(markdown).toBe("# Title\n");
  });

  it("never includes the page itself, whatever its class names are", () => {
    const html =
      '<html class="has-cookie-banner"><body class="nav sidebar cookie-consent-open"><div id="app" class="social-theme"><h1>Title</h1></div></body></html>';
    expect(htmlToMarkdown(html, PAGE_URL).markdown).toBe("# Title\n");
  });

  it("includes elements chosen by the site owner", () => {
    expect(convertBody("<p>Keep</p><p class='promo'>Drop</p>", [".promo"])).toBe("Keep\n");
  });
});

describe("front matter", () => {
  it("has the title and description as valid YAML strings", () => {
    const html =
      '<html><head><title>A: "quoted" title</title><meta name="description" content="Line\none"></head><body>x</body></html>';
    expect(htmlToMarkdown(html, PAGE_URL).markdown).toBe(
      '---\ntitle: "A: \\"quoted\\" title"\ndescription: "Line\\none"\n---\n\nx\n',
    );
  });
});

describe("limits", () => {
  it("handles empty and broken documents", () => {
    expect(htmlToMarkdown("", PAGE_URL).markdown).toBe("\n");
    expect(convertBody("<p>Unclosed <b>bold")).toBe("Unclosed **bold**\n");
  });

  it("rejects documents that would block the event loop", () => {
    const html = `<p>${"x".repeat(MAX_HTML_LENGTH)}</p>`;
    expect(() => htmlToMarkdown(html, PAGE_URL)).toThrow(RangeError);
  });

  it("reports the token estimate of the whole document", () => {
    const { markdown, estimatedTokens } = htmlToMarkdown("<p>Hello world</p>", PAGE_URL);
    expect(estimatedTokens).toBe(Math.ceil(markdown.length / 4));
  });
});
