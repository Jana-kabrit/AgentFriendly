---
"@agent-friendly/core": minor
---

Discovery files describe your site instead of `localhost`.

- Links use the address of the request, or `discovery.siteUrl`
- Files list only what works: tools at their actual endpoints, and the converse and task modes only if there is a handler
- `/.well-known/agent-tools/v{n}.json` returns the tools of one major version. It was linked but always empty
- Each file can be switched off on its own and is then left to your site. `agentJson: false` used to switch off all of them, and `agentTools` and `webagentsMd` had no effect
- `/llms.txt` follows the llmstxt.org format
- Without `discovery.siteUrl` the files are not kept in shared caches, because a client could send a forged host name and have it cached for everybody
- `/agent-debug` belongs to your site unless `debug` is on, and no longer shows request headers, which may contain credentials

**Migration:** set `discovery.siteUrl` to keep the files cacheable by a CDN. Remove `discovery.llmsTxt.excludeRoutes`, which never did anything. The `generate…` functions take a description of the site as their first argument.
