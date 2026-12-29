# @agent-friendly/hono

Use [AgentFriendly](https://github.com/Jana-kabrit/AgentFriendly) in a Hono application, on Cloudflare Workers or elsewhere. It recognizes AI agents, gives them your pages as markdown, and applies your rules for access, privacy and payment. People get exactly the pages they got before.

```bash
npm install @agent-friendly/hono
```

```typescript
import { Hono } from "hono";
import { createAgentFriendlyMiddleware } from "@agent-friendly/hono";

const app = new Hono();
app.use("*", createAgentFriendlyMiddleware({ access: { deny: ["/admin/**"] } }));
```

On Cloudflare Workers, set `compatibility_flags = ["nodejs_compat"]`.

See what an agent receives:

```bash
curl http://localhost:3000/ -H "Accept: text/markdown"
```

- [Guide for Hono](https://jana-kabrit.github.io/AgentFriendly/frameworks/hono/)
- [All options](https://jana-kabrit.github.io/AgentFriendly/reference/config/)

MIT license. Part of [AgentFriendly](https://github.com/Jana-kabrit/AgentFriendly).
