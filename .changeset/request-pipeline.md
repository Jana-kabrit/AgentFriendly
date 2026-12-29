---
"@agent-friendly/core": minor
---

One pipeline handles a request from start to finish, and all layers take part in it.

- New `handle(request, next)` for every framework with Web-standard requests, for example Cloudflare Workers, Deno and Bun. `process()` and `finalize()` are its two halves
- `privacy.enabled` now masks responses. Before, the option had no effect unless you called the masking functions yourself
- Markdown is sent with `Cache-Control: private` and pages with `Vary: Accept`, so that a shared cache cannot give markdown to a browser. `ETag`, `Last-Modified` and `Content-Length` of the original are removed when the body changes
- If a page cannot be converted, the agent receives the HTML
- Pages in an encoding other than UTF-8 are read correctly, and server-sent events pass through as they come
- `minAgentTier` now has an effect: access rules, rate limits and prices apply from this tier on. The default is `suspected-agent`, which includes scripts that do not identify themselves

**Migration for custom adapters:** `process()` returns `instructions` instead of `contentInstructions`. Pass the response of the route handler to `finalize()`, or replace both calls with `handle()`.
