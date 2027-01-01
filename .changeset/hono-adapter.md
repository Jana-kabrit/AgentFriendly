---
"@agent-friendly/hono": minor
---

Responses keep their headers, and all layers apply on every runtime.

- Refusals and discovery files are sent with their content type, `Retry-After` and caching rules. These headers were lost
- A converted page keeps its cookies, and no longer carries the `ETag` and length of the original HTML
- Personal data is masked if `privacy` is enabled
- On Cloudflare Workers, analytics are written before the isolate stops
- `createAgentFriendlyMiddleware` also accepts an `AgentFriendlyMiddleware` instance, so that you can register tools
