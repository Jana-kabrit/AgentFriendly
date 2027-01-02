# @agent-friendly/core

## 0.4.1

### Patch Changes

- 8cf7092: The packages only refer to addresses that belong to the project.
  - `/.well-known/agent-tools.json` no longer names a schema on `agentfriendly.dev`. The project does not own this domain, and the schema never existed
  - The package pages on npm describe the current version, and link to the documentation

- Updated dependencies [8cf7092]
  - @agent-friendly/ua-database@0.4.1

## 0.4.0

### Minor Changes

- 3f4e886: Access rules can no longer be bypassed, and rate limits count correctly.
  - Paths are normalized before they are compared with a rule. `/%61dmin/users`, `//admin/users`, `/docs/../admin` and `/Admin` used to slip past a rule for `/admin/**`
  - `allow-public` now limits an agent type to the paths in `access.allow`. It had no effect
  - `access.operators` also accepts the verified domain of an agent
  - Rate limits use a sliding window per client address or verified identity. An impostor can no longer use up the limit of the agent whose name it claims, and `Retry-After` states the actual wait
  - `robots.txt` lists every known agent of a type, in valid groups, and allows the same paths as the server
  - A limit of zero requests or zero seconds is refused at startup
  - Refusals are sent with `Cache-Control: no-store`

  **Migration:** patterns now ignore upper and lower case. `/admin/**` still covers `/admin` and everything below it.

- 3f9a4dd: People are no longer taken for agents.
  - A missing `Cookie` or `Referer` header is not evidence anymore. Every first visit lacks both, so many people were classified as suspected agents
  - `Accept: */*`, which browsers send for scripts and `fetch()`, no longer counts as a request for markdown
  - Safari and Firefox count as browsers, not only engines with `AppleWebKit` in their name
  - `detection.agentJsonAcceptHeader: false` now has an effect
  - `detection.customAgents` are checked before the agent database, so they can override it
  - The trace explains the tier in words, and says why an identity could not be verified

  **Migration:** remove `detection.requestPatternAnalysis`. The option never did anything.

- c5f6381: Analytics events are actually recorded.

  The SDK described events and storage backends, but nothing created an event, and no backend other than the webhook existed. Now every response, tool call, refusal and visit from an AI product is recorded, if you set one of these:
  - `analytics.webhookUrl` receives each batch of events as a JSON POST request
  - `analytics.adapter` is your own storage: an object with `writeBatch(events)`

  Without either, nothing is collected. No timer runs until there is an event, so the SDK works on Cloudflare Workers. New methods `flush()`, to pass to `waitUntil`, and `close()`, to call on shutdown.

  **Migration:** replace `analytics.storage: "webhook"` and `connectionString` with `analytics.webhookUrl`. Remove `analytics.enabled` and the other values of `storage`, which never did anything.

- 9df0322: Remove `convertResponseToMarkdown`. Use `handle()` or `finalize()` to rewrite a complete response, or `htmlToMarkdown` to convert a string. `htmlToMarkdown` refuses documents longer than 1,000,000 characters, because the conversion would block the server.
- a8c7c07: Delegation tokens are checked strictly and count as evidence.
  - The secret must be at least 32 bytes long. The SDK refuses to start with a shorter one, or without one if `multiTenancy` is enabled
  - Only HS256 tokens with an expiry are accepted
  - A client with a valid token has at least the tier `known-agent`, because a user has authorized it. Before, an unknown client could present a valid token and still be treated as a person
  - The trace says why a token was rejected
  - Tokens are interchangeable between the TypeScript and the Python SDK

  **Migration:** use a secret of at least 32 bytes. Remove `multiTenancy.ormAdapter` and `multiTenancy.authorizationPagePath`, which never did anything.

- 1b6e634: Discovery files describe your site instead of `localhost`.
  - Links use the address of the request, or `discovery.siteUrl`
  - Files list only what works: tools at their actual endpoints, and the converse and task modes only if there is a handler
  - `/.well-known/agent-tools/v{n}.json` returns the tools of one major version. It was linked but always empty
  - Each file can be switched off on its own and is then left to your site. `agentJson: false` used to switch off all of them, and `agentTools` and `webagentsMd` had no effect
  - `/llms.txt` follows the llmstxt.org format
  - Without `discovery.siteUrl` the files are not kept in shared caches, because a client could send a forged host name and have it cached for everybody
  - `/agent-debug` belongs to your site unless `debug` is on, and no longer shows request headers, which may contain credentials

  **Migration:** set `discovery.siteUrl` to keep the files cacheable by a CDN. Remove `discovery.llmsTxt.excludeRoutes`, which never did anything. The `generate…` functions take a description of the site as their first argument.

- ad04a26: Markdown conversion works on every runtime and keeps the content of the page.

  The converter needed packages that were not installed with the SDK. Without them it fell back to regular expressions, which dropped tables, code blocks and list numbers. It now uses Turndown and a DOM written in plain JavaScript, so Node.js, Vercel Edge and Cloudflare Workers all give the same result.
  - Headings, tables, nested lists and code blocks survive, including the `h1`
  - Links and images become absolute, and the title and description become front matter
  - Cookie banners and navigation are removed, but never an element that holds the page itself
  - `/api/**` and `*.json` are excluded at every depth

  **Migration:** remove `content.mdUrlSuffix`, which never did anything. `htmlToMarkdown` returns its result directly instead of a promise. If you installed `jsdom` or `@mozilla/readability` only for this SDK, you can remove them.

- 586c351: New entry point `@agent-friendly/core/node` for frameworks that use the request and response objects of Node.js.

  `fromNodeRequest`, `sendEarlyResponse` and `finalizeNodeResponse` apply the pipeline to every way of sending a response: `end()`, `write()`, streams, `writeHead()` and the helpers of a framework. Large downloads are passed on in pieces and not collected in memory.

- c920b3f: Masking personal data no longer destroys other data.
  - Dates, prices and order numbers are left alone. A card number must have a valid check digit, a phone number must be written like one, and a date only counts if the text calls it a date of birth
  - JSON keeps its formatting and large numbers exactly. New function `maskJsonText`
  - Fields inside arrays are masked, and the original object is not modified
  - A delegation token can lift the masking for one kind of data with a scope such as `reveal:email`

  **Migration:** remove `privacy.nerEnabled`, `privacy.reversibleTokenization` and `privacy.tokenizationSecret`. The first two never did anything, and masking has always been one-way.

- 655f323: One pipeline handles a request from start to finish, and all layers take part in it.
  - New `handle(request, next)` for every framework with Web-standard requests, for example Cloudflare Workers, Deno and Bun. `process()` and `finalize()` are its two halves
  - `privacy.enabled` now masks responses. Before, the option had no effect unless you called the masking functions yourself
  - Markdown is sent with `Cache-Control: private` and pages with `Vary: Accept`, so that a shared cache cannot give markdown to a browser. `ETag`, `Last-Modified` and `Content-Length` of the original are removed when the body changes
  - If a page cannot be converted, the agent receives the HTML
  - Pages in an encoding other than UTF-8 are read correctly, and server-sent events pass through as they come
  - `minAgentTier` now has an effect: access rules, rate limits and prices apply from this tier on. The default is `suspected-agent`, which includes scripts that do not identify themselves

  **Migration for custom adapters:** `process()` returns `instructions` instead of `contentInstructions`. Pass the response of the route handler to `finalize()`, or replace both calls with `handle()`.

- 11dad01: Agents can call the tools that the discovery files list.

  Registered tools were advertised, but nothing answered a call. The SDK now serves:
  - `POST /agent/tools/{name}` calls a tool. `?version=1` selects a version
  - `POST /agent/tasks/{name}` starts a long-running task, and `GET /agent/tasks/{id}` returns its status and result
  - `POST /agent/converse` asks the site a question, if `discovery.converseEndpoint` is set

  Every call is checked before your handler runs: trust tier, delegation token for tools with `tenantScoped`, and the input against the JSON Schema. `piiFields` are masked in the result. Errors of a handler are logged on the server and not shown to the agent.
  - New method `registerTask` for tasks. Results are only visible to the caller that started the task, and the number of running and stored tasks is limited
  - The handler receives the input typed as you declare it: `registerTool<{ query: string }>(...)`

  **Migration:** remove `tools.retainResults`, which never did anything, and `pricing.currency`, since prices are always in USDC. The pricing model `per-token` is gone, because x402 cannot charge an amount that is only known afterwards. `middleware.taskQueue` is replaced by `registerTask`.

- aeb2521: Verify the signatures that agents send today (Web Bot Auth, RFC 9421).

  The previous verifier built the signed text differently from the standard, so it rejected every real signature. Verification now uses `web-bot-auth`, the reference implementation, and passes the official test vectors of the draft.
  - A valid signature of ChatGPT agent or Google-Agent gives the tier `verified-agent`
  - New option `discovery.siteUrl`: the public address of your site. A signature only counts if it was made for this address, so agents are not verified without it. Otherwise another site could repeat a signed request that it has received
  - New option `detection.trustedSignatureAgents`: the operators whose signatures you accept. The server only ever contacts these hosts, so a request cannot make it fetch an arbitrary URL
  - Key directories are cached, requested once at a time, and limited in size and duration
  - Clawdentity tokens are only accepted if you name a registry in `detection.clawdentityRegistryUrl`. Any token of a hard-coded registry was trusted before

  **Migration:** set `discovery.siteUrl`, and replace `verifyRfc9421Signature` with `verifyWebBotAuth`. To keep accepting Clawdentity tokens, set `detection.clawdentityRegistryUrl`.

- 0a98a32: Charge agents with x402 version 2, and only deliver what has been paid for.

  The previous check looked at the fields of the payment, but never at its signature or at the blockchain. Anybody could write a valid payment by hand.
  - A facilitator verifies each payment before your handler runs, and executes it after the handler has succeeded. An agent does not pay for a request that failed, and does not receive a page if the payment falls through
  - The payment terms follow version 2 of the protocol, with the headers `PAYMENT-REQUIRED`, `PAYMENT-SIGNATURE` and `PAYMENT-RESPONSE`
  - New option `monetization.facilitator`, required for x402
  - Tools with `pricing` are charged per call
  - `monetization.tollbit` redirects priced routes to your TollBit paywall
  - `monetization.exempt` accepts path patterns, and the domain or ID of a verified agent. A claimed name is not enough
  - Invalid prices are reported at startup, and paid content stays out of shared caches

  **Migration:** choose a facilitator and set `monetization.facilitator.url`. Remove `monetization.fallback` and `tollbit.redirectBotTraffic`: setting `tollbit.paywallSubdomain` is enough. `checkMonetization`, `generate402Response` and `verifyPaymentProof` are replaced by the class `X402PaymentGate`.

### Patch Changes

- b6caa9a: Recognize agents by their product token, wherever it is in the User-Agent.

  GPTBot, ClaudeBot, PerplexityBot, ChatGPT-User and most other agents name themselves in the middle of a browser-like string. The database only looked at the beginning, so it recognized none of them. An entry for Cursor, on the other hand, matched everybody who uses Chrome on Linux.
  - New match type `token`, which nearly all entries now use
  - 49 AI agents, up from 34, and 25 traditional crawlers. The tests use User-Agent strings that were observed on real sites
  - New category `traditional-crawler` for search engines and link previews. They are served like a browser
  - Entries that matched people or general HTTP libraries are removed
  - `firstSeen` is `null` where the date is unknown
  - The data is part of the module, so the package works without a file system, as on Cloudflare Workers

- Updated dependencies [b6caa9a]
  - @agent-friendly/ua-database@0.4.0

## 0.3.0

### Minor Changes

- ced278b: Bug Fixes

### Patch Changes

- Updated dependencies [ced278b]
  - @agent-friendly/ua-database@0.3.0

## 0.2.0

### Minor Changes

- 6197b52: Initial public release

### Patch Changes

- Updated dependencies [6197b52]
  - @agent-friendly/ua-database@0.2.0
