# @agent-friendly/astro

Use [AgentFriendly](https://github.com/Jana-kabrit/AgentFriendly) in an Astro application that renders on demand. It recognizes AI agents, gives them your pages as markdown, and applies your rules for access, privacy and payment. People get exactly the pages they got before.

```bash
npm install @agent-friendly/astro
```

```javascript
// astro.config.mjs
import { defineConfig } from "astro/config";
import agentFriendly from "@agent-friendly/astro";

export default defineConfig({
  output: "server",
  integrations: [agentFriendly({ access: { deny: ["/admin/**"] } })],
});
```

See what an agent receives:

```bash
curl http://localhost:3000/ -H "Accept: text/markdown"
```

- [Guide for Astro](https://jana-kabrit.github.io/AgentFriendly/frameworks/astro/)
- [All options](https://jana-kabrit.github.io/AgentFriendly/reference/config/)

MIT license. Part of [AgentFriendly](https://github.com/Jana-kabrit/AgentFriendly).
