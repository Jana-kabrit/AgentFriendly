---
title: Express
description: Use AgentFriendly in an Express 4 or 5 application.
---

```bash
npm install @agent-friendly/express
```

```typescript
import express from "express";
import { createAgentFriendlyMiddleware, getAgentContext } from "@agent-friendly/express";

const app = express();
app.use(createAgentFriendlyMiddleware({ access: { deny: ["/admin/**"] } }));

app.get("/docs", (_request, response) => {
  const reader = getAgentContext()?.isAgent ? "agent" : "person";
  response.send(`<html><body><h1>Docs</h1><p>Hello, ${reader}.</p></body></html>`);
});
```

Register it before your routes. Everything that writes to the response is covered: `send`, `json`, `render`, `sendFile` and streams.

## Tools

Create an instance, register [tools](/layers/tools) on it, and pass it on:

```typescript
import { AgentFriendlyMiddleware, createAgentFriendlyMiddleware } from "@agent-friendly/express";

const agentFriendly = new AgentFriendlyMiddleware();
agentFriendly.registerTool({ tool: "ping", description: "Check that the site is up" }, () => "ok");

app.use(createAgentFriendlyMiddleware(agentFriendly));
```

## Order of middleware

- **Compression goes first**: `app.use(compression())`, then this middleware. Otherwise it only sees compressed pages.
- **Body parsers** can go before or after it.

## Behind a proxy

Tell Express to trust it with [`app.set("trust proxy", …)`](https://expressjs.com/en/guide/behind-proxies.html). The address, protocol and host of the client are used for rate limits, links and signatures.

The context is also available as `response.locals.agentContext`. A complete application is in [`examples/express`](https://github.com/Jana-kabrit/AgentFriendly/tree/main/examples/express).
