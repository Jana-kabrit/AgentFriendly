---
"@agent-friendly/core": minor
---

Markdown conversion works on every runtime and keeps the content of the page.

The converter needed packages that were not installed with the SDK. Without them it fell back to regular expressions, which dropped tables, code blocks and list numbers. It now uses Turndown and a DOM written in plain JavaScript, so Node.js, Vercel Edge and Cloudflare Workers all give the same result.

- Headings, tables, nested lists and code blocks survive, including the `h1`
- Links and images become absolute, and the title and description become front matter
- Cookie banners and navigation are removed, but never an element that holds the page itself
- `/api/**` and `*.json` are excluded at every depth

**Migration:** remove `content.mdUrlSuffix`, which never did anything. `htmlToMarkdown` returns its result directly instead of a promise. If you installed `jsdom` or `@mozilla/readability` only for this SDK, you can remove them.
