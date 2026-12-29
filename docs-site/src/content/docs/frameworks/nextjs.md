---
title: Next.js
description: Use AgentFriendly in a Next.js application.
---

```bash
npm install @agent-friendly/next
```

Create `proxy.ts` in Next.js 16, or `middleware.ts` in Next.js 14 and 15:

```typescript
import { createAgentFriendlyMiddleware } from "@agent-friendly/next";

export default createAgentFriendlyMiddleware({
  access: { deny: ["/admin/**"] },
});

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
```

:::caution
The file has to be next to the `app` directory. If your application is in `src/app`, it belongs into `src`. Next.js ignores it anywhere else, without a warning.
:::

It works for static and dynamic pages, and for route handlers.

## How pages become markdown

Next.js does not let middleware change the body of a page. When an agent needs a different body, the middleware requests the page from your application a second time, converts the answer and returns it. People's requests go to the page as usual. The second request reaches your page as a normal one, so your own logs show it.

## Who is asking, in a route handler

The middleware and your route handlers do not share memory, so `getAgentContext()` needs the handler to be wrapped:

```typescript title="app/api/products/route.ts"
import { getAgentContext, withAgentFriendly } from "@agent-friendly/next";

export const GET = withAgentFriendly(() => {
  return Response.json({ requestedBy: getAgentContext()?.tier });
});
```

If you accept [delegation tokens](/layers/multi-tenancy) or use other options of detection, pass the same configuration as in the middleware as the second argument. Without a middleware file, `withAgentFriendly` applies all layers to this one handler.

## Tools

```typescript title="proxy.ts"
import { AgentFriendlyMiddleware, createAgentFriendlyMiddleware } from "@agent-friendly/next";

const agentFriendly = new AgentFriendlyMiddleware();
agentFriendly.registerTool({ tool: "ping", description: "Check that the site is up" }, () => "ok");

export default createAgentFriendlyMiddleware(agentFriendly);
```

In Next.js 14 and 15, middleware runs in the Edge Runtime by default, and so do the tools in it. Libraries that need Node.js, such as most database drivers, do not work there. Next.js 16 runs `proxy.ts` in Node.js.

## Good to know

- Next.js replaces the `Vary` header of prerendered pages. Markdown is sent as `private`, so caches do not mix up the versions, but a CDN that has the HTML page in its cache gives it to agents as well. See [caching](/layers/content#caching).

A complete application is in [`examples/next`](https://github.com/Jana-kabrit/AgentFriendly/tree/main/examples/next).
