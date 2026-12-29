# @agent-friendly/next

Use [AgentFriendly](https://github.com/Jana-kabrit/AgentFriendly) in a Next.js application. It recognizes AI agents, gives them your pages as markdown, and applies your rules for access, privacy and payment. People get exactly the pages they got before.

```bash
npm install @agent-friendly/next
```

Create `proxy.ts` (Next.js 16) or `middleware.ts` (Next.js 14 and 15) next to your `app` directory:

```typescript
import { createAgentFriendlyMiddleware } from "@agent-friendly/next";

export default createAgentFriendlyMiddleware({ access: { deny: ["/admin/**"] } });

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
```

See what an agent receives:

```bash
curl http://localhost:3000/ -H "Accept: text/markdown"
```

- [Guide for Next.js](https://jana-kabrit.github.io/AgentFriendly/frameworks/nextjs/)
- [All options](https://jana-kabrit.github.io/AgentFriendly/reference/config/)

MIT license. Part of [AgentFriendly](https://github.com/Jana-kabrit/AgentFriendly).
