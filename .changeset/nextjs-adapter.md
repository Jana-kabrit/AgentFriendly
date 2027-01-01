---
"@agent-friendly/next": minor
---

Agents receive every page as markdown, not only route handlers.

Next.js does not let middleware change the body of a page. When an agent needs a different body, the adapter now requests the page from your application, rewrites it and answers with the result. People's requests continue to the page as usual.

- The adapter builds for the Edge Runtime and works with Next.js 14 to 16, where the file is called `proxy.ts`
- `withAgentFriendly` applies all layers to a single route handler, passes on the route parameters, and also works without a middleware file. It never converted anything before
- A visit to a wrapped route handler is counted once in analytics, also if the middleware is active
- Links in discovery files use the public host name instead of `localhost:3000`
- `createAgentFriendlyMiddleware` also accepts an `AgentFriendlyMiddleware` instance, so that you can register tools
