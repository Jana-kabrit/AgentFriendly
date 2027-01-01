---
title: Trust tiers
description: The four classes of requests, and what each one means for the other layers.
---

| Tier              | Who                                                                                    | Proof                                                      |
| ----------------- | -------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `human`           | Browsers, search engine crawlers, link previews                                        | None. An agent in a browser is here too                    |
| `suspected-agent` | Clients that ask for markdown, or whose headers no browser sends                       | None                                                       |
| `known-agent`     | Agents in the database, your `customAgents`, and clients with a valid delegation token | A claim, or a token from your application                  |
| `verified-agent`  | Agents that signed the request                                                         | A signature for your `siteUrl`, from an operator you trust |

They are in ascending order, so "at least `known-agent`" includes `verified-agent`.

## What each tier gets

| With the default configuration                                                          | human | suspected | known | verified |
| --------------------------------------------------------------------------------------- | :---: | :-------: | :---: | :------: |
| Markdown, if the client asks for it                                                     |       |     ✓     |   ✓   |    ✓     |
| Markdown without asking ([`proactiveMarkdown`](/layers/content#who-gets-it))            |       |           |   ✓   |    ✓     |
| Access rules, rate limits and prices ([`minAgentTier`](/reference/config#minagenttier)) |       |     ✓     |   ✓   |    ✓     |
| [Masking](/layers/privacy) of personal data, if enabled                                 |       |     ✓     |   ✓   |    ✓     |
| [Tools](/layers/tools) without a `minTier`                                              |       |           |   ✓   |    ✓     |
| Tools with `minTier: "verified-agent"`                                                  |       |           |       |    ✓     |

A person who asks for markdown is a `suspected-agent`, because no browser does that. That is why `curl -H "Accept: text/markdown"` works.

## Compare tiers

```typescript
import { getAgentContext, meetsMinimumTier } from "@agent-friendly/core";

const context = getAgentContext();
const mayExport = context !== null && meetsMinimumTier(context.tier, "verified-agent");
```

```python
from agentfriendly import get_agent_context, meets_minimum_tier

context = get_agent_context()
may_export = context is not None and meets_minimum_tier(context.tier, "verified-agent")
```
