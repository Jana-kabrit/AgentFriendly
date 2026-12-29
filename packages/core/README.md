# @agent-friendly/core

The part of [AgentFriendly](https://github.com/Jana-kabrit/AgentFriendly) that does not depend on a framework: agent detection, markdown, access rules, masking of personal data, tools, x402 payments and delegation tokens.

There are packages for [Express](https://www.npmjs.com/package/@agent-friendly/express), [Next.js](https://www.npmjs.com/package/@agent-friendly/next), [Hono](https://www.npmjs.com/package/@agent-friendly/hono), [Nuxt](https://www.npmjs.com/package/@agent-friendly/nuxt) and [Astro](https://www.npmjs.com/package/@agent-friendly/astro). Use the core directly with any other framework that has Web-standard requests and responses:

```typescript
import { AgentFriendlyMiddleware, fromWebRequest } from "@agent-friendly/core";

const agentFriendly = new AgentFriendlyMiddleware({ access: { deny: ["/admin/**"] } });

export function handleRequest(request: Request, clientAddress: string): Promise<Response> {
  return agentFriendly.handle(fromWebRequest(request, { ip: clientAddress }), () =>
    renderPage(request),
  );
}
```

For frameworks with Node.js requests, `@agent-friendly/core/node` has what the Express package is built from.

- [How it works](https://jana-kabrit.github.io/AgentFriendly/guides/how-it-works/)
- [All options](https://jana-kabrit.github.io/AgentFriendly/reference/config/)

MIT license. Part of [AgentFriendly](https://github.com/Jana-kabrit/AgentFriendly).
