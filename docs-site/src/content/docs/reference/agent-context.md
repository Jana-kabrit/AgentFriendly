---
title: AgentContext
description: Everything the middleware knows about a request.
---

The context is created once per request and does not change. Tools receive it as their second argument. Elsewhere, ask for it:

```typescript
import { getAgentContext } from "@agent-friendly/core";

const context = getAgentContext(); // null outside of a request
```

```python
from agentfriendly import get_agent_context

context = get_agent_context()  # None outside of a request
```

In [Hono](/frameworks/hono) and [Nuxt](/frameworks/nuxt), `getAgentContext` takes the context or event of the framework. In [Next.js](/frameworks/nextjs), it works in handlers that are wrapped with `withAgentFriendly`.

## Who is asking

| TypeScript              | Python              | Description                                                                      |
| ----------------------- | ------------------- | -------------------------------------------------------------------------------- |
| `isAgent`               | `is_agent`          | Whether the tier is above `human`                                                |
| `tier`                  | `tier`              | The [trust tier](/reference/trust-tier)                                          |
| `tierResolution.reason` | `tier_reason`       | Why, in words                                                                    |
| `signals`               | `signals`           | What contributed to it. See [detection](/layers/detection#signals)               |
| `matchedAgent`          | `matched_agent`     | The entry in the database, with `agentName`, `operator`, `category` and more     |
| `agentCategory`         | `agent_category`    | Kind of agent, such as `training-crawler`                                        |
| `verifiedIdentity`      | `verified_identity` | Only for verified agents: `operatorDomain` and `agentId`                         |
| `tenantContext`         | `tenant_context`    | Only with a [token](/layers/multi-tenancy): the user, tenant, session and scopes |

`matchedAgent` is what a client claims to be. `verifiedIdentity` is proven.

## The request

| TypeScript          | Python               | Description                                                  |
| ------------------- | -------------------- | ------------------------------------------------------------ |
| `requestId`         | `request_id`         | Unique ID, also in [analytics](/layers/analytics) events     |
| `receivedAt`        | `received_at`        | When it arrived, in ISO 8601                                 |
| `method`            | `method`             | HTTP method                                                  |
| `path`              | `path`               | Path, decoded and normalized. Rules are matched against this |
| `headers`           | `headers`            | All headers, with names in lowercase                         |
| `userAgent`         | `user_agent`         | The User-Agent header                                        |
| `requestedMarkdown` | `requested_markdown` | Whether the client asked for markdown                        |
| `ip`                | `ip`                 | Address of the client, if known                              |
| `trace`             |                      | What detection did, for `/agent-debug`                       |
