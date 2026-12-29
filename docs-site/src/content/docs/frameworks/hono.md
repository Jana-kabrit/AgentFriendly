---
title: Hono
description: Use AgentFriendly in a Hono application, on Cloudflare Workers or elsewhere.
---

```bash
npm install @agent-friendly/hono
```

```typescript
import { Hono } from "hono";
import { createAgentFriendlyMiddleware, getAgentContext } from "@agent-friendly/hono";

const app = new Hono();
app.use("*", createAgentFriendlyMiddleware({ access: { deny: ["/admin/**"] } }));

app.get("/docs", (context) => {
  const reader = getAgentContext(context)?.isAgent ? "agent" : "person";
  return context.html(`<html><body><h1>Docs</h1><p>Hello, ${reader}.</p></body></html>`);
});

export default app;
```

`getAgentContext` takes Hono's context, so it needs no `AsyncLocalStorage`.

## Cloudflare Workers

The core uses `AsyncLocalStorage`, which Workers provide with a compatibility flag:

```toml title="wrangler.toml"
compatibility_flags = ["nodejs_compat"]
```

`nodejs_als` is enough if you want nothing else from Node.js. Analytics events are written after the response with `waitUntil`.

Rate limits, tasks and revoked sessions are kept in memory, and Cloudflare runs your Worker in many places at once. Use Cloudflare's own rate limiting there.

## Tools

```typescript
import { AgentFriendlyMiddleware, createAgentFriendlyMiddleware } from "@agent-friendly/hono";

const agentFriendly = new AgentFriendlyMiddleware();
agentFriendly.registerTool({ tool: "ping", description: "Check that the site is up" }, () => "ok");

honoApp.use("*", createAgentFriendlyMiddleware(agentFriendly));
```

## Client addresses

Rate limits use the address in `CF-Connecting-IP`. On other platforms, Hono does not know the address of the client, and all agents that are not verified share one limit.
