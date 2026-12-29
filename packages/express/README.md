# @agent-friendly/express

Use [AgentFriendly](https://github.com/Jana-kabrit/AgentFriendly) in an Express 4 or 5 application. It recognizes AI agents, gives them your pages as markdown, and applies your rules for access, privacy and payment. People get exactly the pages they got before.

```bash
npm install @agent-friendly/express
```

```typescript
import express from "express";
import { createAgentFriendlyMiddleware } from "@agent-friendly/express";

const app = express();
app.use(createAgentFriendlyMiddleware({ access: { deny: ["/admin/**"] } }));
```

See what an agent receives:

```bash
curl http://localhost:3000/ -H "Accept: text/markdown"
```

- [Guide for Express](https://jana-kabrit.github.io/AgentFriendly/frameworks/express/)
- [All options](https://jana-kabrit.github.io/AgentFriendly/reference/config/)

MIT license. Part of [AgentFriendly](https://github.com/Jana-kabrit/AgentFriendly).
