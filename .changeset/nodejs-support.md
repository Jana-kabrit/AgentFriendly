---
"@agent-friendly/core": minor
---

New entry point `@agent-friendly/core/node` for frameworks that use the request and response objects of Node.js.

`fromNodeRequest`, `sendEarlyResponse` and `finalizeNodeResponse` apply the pipeline to every way of sending a response: `end()`, `write()`, streams, `writeHead()` and the helpers of a framework. Large downloads are passed on in pieces and not collected in memory.
