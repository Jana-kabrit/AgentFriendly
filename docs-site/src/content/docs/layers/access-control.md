---
title: "Layer 4: Access control"
description: Which agents may see what, and how often they may ask.
---

Rules apply to agents only. People are never refused or limited.

## Close routes to agents

```typescript
createAgentFriendlyMiddleware({
  access: {
    deny: ["/admin/**", "/checkout/**"],
    allow: ["/checkout/help"],
  },
});
```

Agents get `403` for a denied path, with an explanation in markdown. A path in `allow` is an exception from `deny`.

| Pattern         | Matches                          |
| --------------- | -------------------------------- |
| `/admin`        | Only this path                   |
| `/admin/*`      | One more segment: `/admin/users` |
| `/admin/**`     | `/admin` and everything below    |
| `/{de,fr}/shop` | `/de/shop` and `/fr/shop`        |

Paths are compared after decoding, without regard to case, duplicate slashes or `..`, so `/%61dmin` and `//Admin` are covered as well.

:::caution
These rules keep out agents that can be recognized. They do not replace authentication: private data has to be protected against everyone.
:::

## Rules for kinds of agents

```typescript
createAgentFriendlyMiddleware({
  access: {
    agentTypes: {
      "training-crawler": "deny-all",
      "search-bot": "allow-all",
      "suspected-agent": "allow-public",
    },
    allow: ["/docs/**", "/blog/**"],
  },
});
```

| Kind                | Examples                                                    |
| ------------------- | ----------------------------------------------------------- |
| `training-crawler`  | GPTBot, ClaudeBot, CCBot                                    |
| `search-bot`        | OAI-SearchBot, PerplexityBot                                |
| `interactive-agent` | ChatGPT-User, Claude-User, Claude Code: a person is waiting |
| `browser-agent`     | Agents that operate a browser and say so                    |
| `suspected-agent`   | Clients that behave like an agent and match no known one    |

| Policy         | Effect                                                       |
| -------------- | ------------------------------------------------------------ |
| `deny-all`     | Every request is refused                                     |
| `allow-public` | Only paths in `allow` are open. If `allow` is empty, all are |
| `allow-all`    | No restriction besides `deny`                                |

## Rules for operators

Use the operator's name from the database, or the domain of a [verified agent](/layers/detection#verified-agents):

```typescript
createAgentFriendlyMiddleware({
  access: { operators: { ByteDance: "deny-all", "chatgpt.com": "allow-all" } },
});
```

The first rule that refuses wins: allowing an operator does not lift a rule against its kind of agent.

## Limit the request rate

```typescript
createAgentFriendlyMiddleware({
  access: { rateLimit: { maxRequests: 60, windowSeconds: 60 } },
});
```

Agents above the limit get `429` with a `Retry-After` header. `keyBy` decides what is counted together:

| Value                  | Counts by                                                          |
| ---------------------- | ------------------------------------------------------------------ |
| `"identity"` (default) | The verified agent, or the IP address if the agent is not verified |
| `"ip"`                 | The IP address                                                     |
| `"ua"`                 | The User-Agent. Anyone can use up the quota of somebody else       |

:::note
Requests are counted in the memory of each process. With several instances, each allows the full limit. Behind a proxy, make sure that your framework reports the address of the client and not that of the proxy, or all agents share one limit. The adapters for Next.js, Nuxt and Hono read `X-Forwarded-For`: your proxy has to replace this header, not add to it, or clients can make up addresses.
:::

## robots.txt

`robots.txt` asks crawlers to stay away, and the rules above make sure of it. Generate one from the other, and append the result to your file:

```typescript
import { generateRobotsTxtAiSection } from "@agent-friendly/core";

const robotsTxt = generateRobotsTxtAiSection(
  { deny: ["/admin/**"], agentTypes: { "training-crawler": "deny-all" } },
  { "ai-train": false },
);
```

The result allows the paths that the server allows, with one difference: `robots.txt` has no pattern for a single segment, so `/docs/*` also covers `/docs/guides/start`.

## Options

| Option       | Default | Description                                             |
| ------------ | ------- | ------------------------------------------------------- |
| `deny`       | `[]`    | Path patterns that agents may not access                |
| `allow`      | `[]`    | Exceptions from `deny`, and the paths of `allow-public` |
| `agentTypes` | `{}`    | Policies by kind of agent                               |
| `operators`  | `{}`    | Policies by operator                                    |
| `rateLimit`  |         | `maxRequests`, `windowSeconds` (60) and `keyBy`         |

`minAgentTier`, at the top level of the configuration, is the lowest tier that these rules and [prices](/layers/monetization) apply to. The default is `"suspected-agent"`. Set it to `"known-agent"` to spare clients that are only suspected.
