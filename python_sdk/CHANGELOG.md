# Changelog

All notable changes to the Python SDK. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

## Unreleased

## 0.2.1

### Fixed

- The package linked to a domain that does not belong to the project, for its homepage, its
  documentation and its contact address. It now links to the documentation and the repository.
- `/.well-known/agent-tools.json` no longer names a schema on that domain. The schema never
  existed.

## 0.2.0

The first version that can be installed and used. It behaves like the TypeScript SDK, which
is checked with shared fixtures.

**Do not rely on 0.1.0** for access rules, payments or privacy, not even from a source
checkout: rules could be bypassed, payments could be written by hand, and masking had no effect.

### Added

- `AgentFriendlyConfig.from_dict` creates a configuration from nested dictionaries and refuses
  options that do not exist.
- Signatures of agents are verified (Web Bot Auth, RFC 9421). A valid signature from an
  operator in `DetectionConfig.trusted_signature_agents`, by default ChatGPT agent and
  Google-Agent, gives the tier `verified-agent`. The server only ever contacts these hosts.
- `DiscoveryConfig.site_url`, the public address of your site. A signature only counts if it was
  made for this address, so agents are not verified without it. Otherwise another site could
  repeat a signed request that it has received.
- `mask_json` masks a JSON document and keeps its formatting and large numbers.
  `should_mask_pii` applies `apply_to_routes` and `exclude_routes`.
- `AgentFriendlyMiddleware.finalize` converts and masks the response of a route handler.
  `process` takes an `AgentRequest`, and its result says in `instructions` what has to happen
  to the response.
- Tools. `AgentFriendlyMiddleware.register_tool` offers a function of your site to agents at
  `POST /agent/tools/{name}`. The trust tier, the delegation token and the input are checked
  before the function runs, and `pii_fields` are masked in its result.
- Discovery files use `DiscoveryConfig.site_url` for links. Without it, links use the host name
  that the client sent, so the files are kept out of shared caches.
- `AnalyticsConfig.webhook_url` and `adapter`. A background thread writes the events in
  batches, and once more when the process exits.
- `MonetizationConfig.facilitator`, the service that verifies a payment before the request and
  executes it after the response has succeeded. It is required for x402.
- Tools with a `price` are charged per call.
- `agentfriendly.adapters.asgi` for any ASGI framework. The adapters also accept an
  `AgentFriendlyMiddleware` with registered tools instead of a configuration.

### Changed

- `AgentContext` is immutable. `tier_reason` says in words why a request has its tier, and
  `trace` is gone. `ip` is new.
- `run_detection_pipeline` takes an `AgentRequest`.
- Path patterns ignore upper and lower case. `*` matches within one segment and `**` at any
  depth.
- An unusable configuration, such as a rate limit of zero, is refused at startup.
- `evaluate_policy` is replaced by `find_denial`, which returns the reason or `None`.
- The converter is part of the package, so `agentfriendly[content]` is no longer needed.
- `should_serve_markdown` no longer takes the content options, and `build_passthrough_headers`
  is now called `build_agent_response_headers`.
- `mask_text_content` is now called `mask_text`.
- Delegation tokens have the same format in both SDKs, so either one accepts the tokens of the
  other. The secret must be at least 32 bytes long, and `validate_delegation_token` is no
  longer asynchronous.
- Analytics are off unless `webhook_url` or `adapter` is set. `flush_interval_ms` is now
  `flush_interval_seconds`.
- Payments follow version 2 of the x402 protocol, with the headers `PAYMENT-REQUIRED`,
  `PAYMENT-SIGNATURE` and `PAYMENT-RESPONSE`.
- `MonetizationConfig.exempt` accepts path patterns, and the domain or ID of a verified agent.
  A claimed name is not enough.
- `MonetizationConfig.fallback` is replaced by `tollbit_paywall_subdomain`.
- Django: an option in `settings.AGENTFRIENDLY` that does not exist is reported. The setting
  can also be the dotted path of an `AgentFriendlyMiddleware` with registered tools.
- `html_to_markdown` refuses documents longer than 1,000,000 characters, because the conversion
  would block the server. The adapters send such pages as HTML.

### Fixed

- The package can be installed. The wheel of 0.1.0 did not contain the agent database, so
  `import agentfriendly` failed.
- GPTBot, ClaudeBot, PerplexityBot, ChatGPT-User and most other agents are recognized. Their
  names were only looked for at the beginning of the User-Agent.
- People who use Chrome on Linux are no longer taken for Cursor, and search engines are served
  like a browser.
- People are no longer taken for agents. A missing `Cookie` or `Referer` header, which every
  first visit lacks, counted as evidence, and `Accept: */*` counted as a request for markdown.
- Paths are normalized before any rule sees them, so `/%61dmin` and `//admin` are treated like
  `/admin`.
- `DetectionConfig.agent_json_accept_header` has an effect, and `custom_agents` can override
  the database.
- A rule for `/admin/**` also covers `/admin` itself.
- Rate limits use a sliding window per IP address or verified agent. An impostor can no longer
  use up the limit of the agent whose name it claims.
- `allow-public` limits an agent type to the paths in `allow`. `robots.txt` lists every known
  agent of a type, and allows the same paths as the server.
- HTML is converted with its tables, links, code blocks and numbered lists, to the same
  markdown as in the TypeScript SDK. A cookie banner is removed, but never an element that
  holds the page itself.
- Masking personal data leaves dates, prices and order numbers alone. A card number must have a
  valid check digit, a phone number must be written like one, and a date only counts if the
  text calls it a date of birth.
- `PrivacyConfig.enabled` masks responses. It had no effect. Server-sent events pass through as
  they come.
- Markdown is sent with `Cache-Control: private` and pages with `Vary: Accept`, so that a
  shared cache cannot give markdown to a browser.
- A client with a valid delegation token has at least the tier `known-agent`, and `tier_reason`
  says why a token was rejected.
- `min_agent_tier` has an effect: access rules, rate limits and prices apply from this tier on.
  The default is `suspected-agent`.
- `/agent-debug` works in debug mode, and leaves out the request headers, which may contain
  credentials.
- Django: people are no longer classified as agents. The names of all headers had the prefix
  `http_`, so nobody seemed to use a browser.
- Discovery files describe your site instead of `localhost`. They list the registered tools at
  their endpoints, and each file can be switched off on its own.
- `/.well-known/agent-tools/v{n}.json` returns the tools of one major version.
- Analytics events are recorded. The SDK described events, but created none.
- Payments are verified. The fields of a payment were compared with the price, but nobody
  checked its signature or executed it, so a payment could be written by hand.
- Django: streams and files no longer end in a server error for agents, and JSON is masked.
- FastAPI and Starlette: a converted page keeps all its cookies, not only the first one, and
  JSON is masked.
- Flask: files no longer end in a server error for agents, and JSON is masked.

### Removed

- `DetectionConfig.request_pattern_analysis`, which nothing read.
- `ContentConfig.md_url_suffix`, which nothing read.
- `PrivacyConfig.ner_enabled`, `reversible_tokenization` and `tokenization_secret`, which
  nothing read.
- `MultiTenancyConfig.orm_adapter` and `authorization_page_path`, which nothing read.
- `ToolsConfig.task_timeout_seconds`, `retain_results` and `result_retention_seconds`, which
  nothing read.
- `LlmsTxtConfig.exclude_routes`, which nothing read.
- `AnalyticsConfig.enabled`, `storage` and `connection_string`, and the extras
  `analytics-postgres`, `analytics-clickhouse` and `analytics-sqlite`. No storage backend
  existed.
