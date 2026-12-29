---
"@agent-friendly/express": minor
---

All layers apply to every response of an Express application.

- Pages are converted and masked whether a route uses `response.send`, `json`, `end`, `write` or a stream. Before, only `send` with an explicit HTML content type was converted
- Rules match the full path when the middleware or a router is mounted below a path
- An error in the SDK reaches the error handler of the application. In Express 4, the request was left hanging
- `createAgentFriendlyMiddleware` also accepts an `AgentFriendlyMiddleware` instance, so that you can register tools
- The types fit Express 4 and Express 5
