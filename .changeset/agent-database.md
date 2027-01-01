---
"@agent-friendly/ua-database": minor
"@agent-friendly/core": patch
---

Recognize agents by their product token, wherever it is in the User-Agent.

GPTBot, ClaudeBot, PerplexityBot, ChatGPT-User and most other agents name themselves in the middle of a browser-like string. The database only looked at the beginning, so it recognized none of them. An entry for Cursor, on the other hand, matched everybody who uses Chrome on Linux.

- New match type `token`, which nearly all entries now use
- 49 AI agents, up from 34, and 25 traditional crawlers. The tests use User-Agent strings that were observed on real sites
- New category `traditional-crawler` for search engines and link previews. They are served like a browser
- Entries that matched people or general HTTP libraries are removed
- `firstSeen` is `null` where the date is unknown
- The data is part of the module, so the package works without a file system, as on Cloudflare Workers
