# @agent-friendly/ua-database

The User-Agents of AI agents and crawlers, with their operators and what they do. Used by [AgentFriendly](https://github.com/Jana-kabrit/AgentFriendly), and useful without it.

```typescript
import { matchUserAgent } from "@agent-friendly/ua-database";

const match = matchUserAgent(
  "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.3; +https://openai.com/gptbot)",
);
console.log(match?.entry.agentName, match?.entry.operator, match?.entry.category);
// GPTBot OpenAI training-crawler
```

A User-Agent is a claim that anyone can make. Search engines and link previews have the category `traditional-crawler`.

The plain data is at `@agent-friendly/ua-database/data`. An agent is missing? [Add it](https://github.com/Jana-kabrit/AgentFriendly/blob/main/packages/ua-database/AGENTS.md).

MIT license. Part of [AgentFriendly](https://github.com/Jana-kabrit/AgentFriendly).
