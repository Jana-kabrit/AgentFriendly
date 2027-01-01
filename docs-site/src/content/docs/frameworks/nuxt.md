---
title: Nuxt
description: Use AgentFriendly in a Nuxt 3 or 4 application.
---

```bash
npm install @agent-friendly/nuxt
```

```typescript title="nuxt.config.ts"
export default defineNuxtConfig({
  modules: ["@agent-friendly/nuxt"],
  agentFriendly: {
    access: { deny: ["/admin/**"] },
  },
});
```

The module covers all pages and server routes.

## Secrets

The options become private runtime configuration. Set secrets with environment variables, not in the file:

```bash
NUXT_AGENT_FRIENDLY_MULTI_TENANCY_TOKEN_SECRET=...
```

Nuxt only reads variables for options that exist, so add `multiTenancy: { enabled: true, tokenSecret: "" }`.

## Who is asking

```typescript title="server/api/products.get.ts"
import { getAgentContext } from "@agent-friendly/nuxt/server";

export default defineEventHandler((event) => ({
  requestedBy: getAgentContext(event)?.tier,
}));
```

## Tools, functions and regular expressions

These cannot be part of a configuration file that is copied into the server bundle. Leave the module out, and create the middleware yourself:

```typescript title="server/middleware/agent-friendly.ts"
import { AgentFriendlyMiddleware, createH3Middleware } from "@agent-friendly/nuxt/server";

const agentFriendly = new AgentFriendlyMiddleware({ access: { deny: ["/admin/**"] } });
agentFriendly.registerTool({ tool: "ping", description: "Check that the site is up" }, () => "ok");

export default createH3Middleware(agentFriendly);
```

## Good to know

- **Only pages that are rendered on request** can become markdown. Pages that Nuxt generates at build time are files, which your web server sends to everyone without running any code. The same is true for pages with the route rule `isr`: the platform stores the first answer, so do not use it for pages that agents should receive differently.
- **Requests of your application to itself**, such as `$fetch("/api/products")` while a page is rendered, are not treated as an agent's. In such a route, `getAgentContext` returns the context of the page's visitor with `useFetch`, and `null` with `$fetch`.
