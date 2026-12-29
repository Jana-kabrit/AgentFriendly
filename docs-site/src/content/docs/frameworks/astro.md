---
title: Astro
description: Use AgentFriendly in an Astro application that renders on demand.
---

```bash
npm install @agent-friendly/astro
```

## As an integration

```javascript title="astro.config.mjs"
import { defineConfig } from "astro/config";
import agentFriendly from "@agent-friendly/astro";

export default defineConfig({
  output: "server",
  integrations: [agentFriendly({ access: { deny: ["/admin/**"] } })],
});
```

The configuration is written into the server bundle. It has to be plain data, and must not contain secrets.

## As middleware

For [tools](/layers/tools), secrets, functions and regular expressions, use `src/middleware.ts` instead of the integration:

```typescript title="src/middleware.ts"
import { AgentFriendlyMiddleware, createAgentFriendlyMiddleware } from "@agent-friendly/astro";

const agentFriendly = new AgentFriendlyMiddleware({ access: { deny: ["/admin/**"] } });
agentFriendly.registerTool({ tool: "ping", description: "Check that the site is up" }, () => "ok");

export const onRequest = createAgentFriendlyMiddleware(agentFriendly);
```

If you have other middleware, combine them with Astro's `sequence()`.

## Who is asking

```astro
---
const { isAgent } = Astro.locals.agentFriendly;
---

<p>Hello, {isAgent ? "agent" : "person"}.</p>
```

## Good to know

- **Only pages that are rendered on demand** can become markdown. A prerendered page is a file, which the web server sends to everyone without running any code.
- **Host names.** Astro 5 and later ignore the `Host` header unless it is listed in `security.allowedDomains`, and use `localhost` instead. List your domain there, or links and signatures are wrong. For links alone, `discovery.siteUrl` is enough.
