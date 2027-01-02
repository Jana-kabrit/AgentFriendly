# @agent-friendly/ua-database

## 0.4.1

### Patch Changes

- 8cf7092: The packages only refer to addresses that belong to the project.
  - `/.well-known/agent-tools.json` no longer names a schema on `agentfriendly.dev`. The project does not own this domain, and the schema never existed
  - The package pages on npm describe the current version, and link to the documentation

## 0.4.0

### Minor Changes

- b6caa9a: Recognize agents by their product token, wherever it is in the User-Agent.

  GPTBot, ClaudeBot, PerplexityBot, ChatGPT-User and most other agents name themselves in the middle of a browser-like string. The database only looked at the beginning, so it recognized none of them. An entry for Cursor, on the other hand, matched everybody who uses Chrome on Linux.
  - New match type `token`, which nearly all entries now use
  - 49 AI agents, up from 34, and 25 traditional crawlers. The tests use User-Agent strings that were observed on real sites
  - New category `traditional-crawler` for search engines and link previews. They are served like a browser
  - Entries that matched people or general HTTP libraries are removed
  - `firstSeen` is `null` where the date is unknown
  - The data is part of the module, so the package works without a file system, as on Cloudflare Workers

## 0.3.0

### Minor Changes

- ced278b: Bug Fixes

## 0.2.0

### Minor Changes

- 6197b52: Initial public release
