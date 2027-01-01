---
"@agent-friendly/nuxt": minor
---

The Nuxt module can be installed, and works with Nuxt 3 and 4.

The package named files as its entry points that were never part of it, so adding the module stopped the application.

- Pages and API routes are converted and masked, however they are sent
- This works on a Node.js server and on platforms such as AWS Lambda, Netlify and Cloudflare
- Requests of the application to itself, for example `$fetch` during rendering, are not taken for an agent
- New entry point `@agent-friendly/nuxt/server` for server code, with `createH3Middleware` and `getAgentContext(event)`
- Options that cannot be copied into the server, such as functions, are reported at startup

**Migration:** import `createH3Middleware`, `issueDelegationToken` and the other server functions from `@agent-friendly/nuxt/server`. Remove `defineAgentFriendlyHandler`: the middleware converts the pages itself.
