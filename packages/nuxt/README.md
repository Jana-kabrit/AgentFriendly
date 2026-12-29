# @agent-friendly/nuxt

Use [AgentFriendly](https://github.com/Jana-kabrit/AgentFriendly) in a Nuxt 3 or 4 application. It recognizes AI agents, gives them your pages as markdown, and applies your rules for access, privacy and payment. People get exactly the pages they got before.

```bash
npm install @agent-friendly/nuxt
```

```typescript
// nuxt.config.ts
export default defineNuxtConfig({
  modules: ["@agent-friendly/nuxt"],
  agentFriendly: { access: { deny: ["/admin/**"] } },
});
```

See what an agent receives:

```bash
curl http://localhost:3000/ -H "Accept: text/markdown"
```

- [Guide for Nuxt](https://jana-kabrit.github.io/AgentFriendly/frameworks/nuxt/)
- [All options](https://jana-kabrit.github.io/AgentFriendly/reference/config/)

MIT license. Part of [AgentFriendly](https://github.com/Jana-kabrit/AgentFriendly).
