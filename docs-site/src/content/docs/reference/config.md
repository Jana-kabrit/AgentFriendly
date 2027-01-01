---
title: Configuration
description: All options of AgentFriendlyConfig, with their defaults.
---

Everything is optional. This is the configuration you get without setting anything:

```typescript
import type { AgentFriendlyConfig } from "@agent-friendly/core";

const config: AgentFriendlyConfig = {
  detection: {
    proactiveMarkdown: "known",
    customAgents: [],
    headerHeuristics: true,
    agentJsonAcceptHeader: true,
    trustedSignatureAgents: ["chatgpt.com", "agent.bot.goog"],
  },
  discovery: {
    llmsTxt: {},
    agentTools: true,
    webagentsMd: true,
    agentJson: true,
  },
  content: {
    markdown: true,
    signals: { "ai-train": false, "ai-input": true, search: true },
    excludeFromMarkdown: [],
    stripSelectors: [],
    tokenHeader: true,
  },
  analytics: {
    webhookHeaders: {},
    trackLlmReferrals: true,
    batchSize: 50,
    flushIntervalMs: 5000,
  },
  access: {
    deny: [],
    allow: [],
    agentTypes: {},
    operators: {},
  },
  privacy: {
    enabled: false,
    additionalPatterns: [],
    applyToRoutes: ["**"],
    excludeRoutes: [],
  },
  tools: {
    enabled: true,
    basePath: "/agent",
    taskTimeoutMs: 300_000,
    resultRetentionSeconds: 86_400,
  },
  monetization: {
    enabled: false,
    network: "base-mainnet",
    routes: {},
    exempt: [],
  },
  multiTenancy: {
    enabled: false,
    sessionTtlSeconds: 3600,
  },
  minAgentTier: "suspected-agent",
  debug: false,
};
```

The options without a default are not listed here. They are explained on the page of their layer:

| Section                                         | Options without a default                 |
| ----------------------------------------------- | ----------------------------------------- |
| [`detection`](/layers/detection#options)        | `clawdentityRegistryUrl`                  |
| [`discovery`](/layers/discovery#options)        | `siteUrl`, `converseEndpoint`             |
| [`content`](/layers/content#options)            |                                           |
| [`analytics`](/layers/analytics#options)        | `webhookUrl`, `adapter`                   |
| [`access`](/layers/access-control#options)      | `rateLimit`                               |
| [`privacy`](/layers/privacy#options)            |                                           |
| [`tools`](/layers/tools#options)                |                                           |
| [`monetization`](/layers/monetization#options)  | `walletAddress`, `facilitator`, `tollbit` |
| [`multiTenancy`](/layers/multi-tenancy#options) | `tokenSecret`                             |

## Options for all layers

### `minAgentTier`

The lowest [tier](/reference/trust-tier) that access rules, rate limits and prices apply to. Requests below it pass like those of people. [Tools](/layers/tools) are only for agents, so their rules always apply.

### `debug`

Adds `x-agentfriendly-*` headers to responses for agents, and serves `/agent-debug`, which shows how your request was classified. Never enable it in production.

## Mistakes are reported at startup

A layer that is enabled without what it needs would silently do nothing, so the middleware refuses to start: with payments but no facilitator, with tokens but no secret of 32 bytes, with a price that is not a positive amount, with a trusted signer that is not a host name, or with a `siteUrl` that is not a URL.

## Python

The names are in `snake_case`, and each section is a class:

```python
from agentfriendly import (
    AccessConfig,
    AgentFriendlyConfig,
    ContentConfig,
    ContentSignalsConfig,
    RateLimitConfig,
)

config = AgentFriendlyConfig(
    content=ContentConfig(signals=ContentSignalsConfig(ai_train=False)),
    access=AccessConfig(
        deny=["/admin/**"],
        agent_types={"training-crawler": "deny-all"},
        rate_limit=RateLimitConfig(max_requests=60, window_seconds=60),
    ),
)
```

Nested dictionaries work as well, with `AgentFriendlyConfig.from_dict()` or in Django's settings. An option that does not exist is an error.

These are different in Python:

| TypeScript                                                                              | Python                                   |
| --------------------------------------------------------------------------------------- | ---------------------------------------- |
| `analytics.flushIntervalMs`                                                             | `analytics.flush_interval_seconds`       |
| `monetization.tollbit.paywallSubdomain`                                                 | `monetization.tollbit_paywall_subdomain` |
| `facilitator.createHeaders`                                                             | `create_headers`, a coroutine function   |
| `clawdentityRegistryUrl`, `converseEndpoint`, `taskTimeoutMs`, `resultRetentionSeconds` | Not available                            |
