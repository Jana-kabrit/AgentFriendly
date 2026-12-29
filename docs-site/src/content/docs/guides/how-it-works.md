---
title: How it works
description: What happens to a request, step by step.
---

The middleware does its work in two steps: one before your route handler and one after it.

```text
request
   │
   ▼
 identify ────────────  who is asking (0), and for which user (8)
   │
   ▼
 a discovery file? ───  llms.txt, agent.json, … (1) ──────────────► response
   │
   ▼
 a person? ───────────  no rules apply ──────► your route handler ─► response
   │
   ▼
 allowed? ────────────  no: 403 or 429 (4) ────────────────────────► response
   │
   ▼
 paid for? ───────────  no: 402 (7) ───────────────────────────────► response
   │
   ▼
 a tool call? ────────  validate the input and run the tool (6) ───┐
   │                                                               │
   ▼                                                               │
 your route handler                                                │
   │                                                               │
   ▼                                                               │
 convert to markdown (2)                                           │
   │                                                               │
   ▼                                                               │
 mask personal data (5) ◄──────────────────────────────────────────┘
   │
   ▼
 settle the payment (7)
   │
   ▼
response
```

The numbers are the [layers](/guides/introduction#what-it-does). Analytics (3) records an event at each exit.

## Before your route handler

1. **Identify.** [Detection](/layers/detection) looks at the `Accept` header, the User-Agent, the shape of the headers, and a signature if there is one. If the request has a [delegation token](/layers/multi-tenancy), it finds out which user the agent acts for.
2. **Discovery files** are public, so they are served before any rule applies.
3. **People** go straight to your route handler. The only thing that changes for them is a `Vary: Accept` header on pages that also exist as markdown, which caches need.
4. **Rules** are checked for agents: [access](/layers/access-control), then the rate limit, then [payment](/layers/monetization). The order matters: an agent is never asked to pay for something it may not have.
5. **A tool call** is answered here. Your route handlers are not involved.

## After your route handler

1. **HTML becomes [markdown](/layers/content)**, if the agent should get it.
2. **Personal data is [masked](/layers/privacy)** in the result, if you enabled it.
3. **The payment is settled**, but only if the response was successful. If the payment fails now, the agent gets the refusal instead of the content.

Responses that need none of this, such as images and event streams, pass through without being collected in memory.

## Who is asking, from anywhere

The result of the first step is the [AgentContext](/reference/agent-context). It is available everywhere in your code while the request is being handled:

```typescript
import { getAgentContext } from "@agent-friendly/core";

const context = getAgentContext();
if (context?.isAgent) {
  console.log(context.tier, context.tierResolution.reason);
}
```

## Two SDKs, one behaviour

The TypeScript and the Python SDK are separate implementations that run the same [conformance fixtures](https://github.com/Jana-kabrit/AgentFriendly/tree/main/conformance): real User-Agent strings, headers, paths, HTML pages, and the official test vectors for signatures. Where the documentation shows only one language, the other behaves the same. Python options are written in `snake_case`.

## Finding out why

With `debug: true`, responses to agents have headers such as `x-agentfriendly-tier`, and `/agent-debug` shows how your own request was classified:

```bash
curl http://localhost:3000/agent-debug -A "GPTBot/1.3"
```

Do not enable this in production: it tells everyone how your detection sees them.
