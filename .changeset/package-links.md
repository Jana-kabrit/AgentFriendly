---
"@agent-friendly/core": patch
"@agent-friendly/ua-database": patch
"@agent-friendly/express": patch
"@agent-friendly/hono": patch
"@agent-friendly/next": patch
"@agent-friendly/nuxt": patch
"@agent-friendly/astro": patch
"@agent-friendly/cli": patch
---

The packages only refer to addresses that belong to the project.

- `/.well-known/agent-tools.json` no longer names a schema on `agentfriendly.dev`. The project does not own this domain, and the schema never existed
- The package pages on npm describe the current version, and link to the documentation
