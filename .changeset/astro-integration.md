---
"@agent-friendly/astro": minor
---

The Astro integration works, and with the options you give it.

It registered a middleware file that the package does not export, so a project with the integration did not build. The options were ignored as well.

- `agentFriendly({ ... })` in `astro.config.mjs` applies your options. Options that cannot be copied into the server bundle, such as functions, are reported at startup
- Access rules no longer apply to the build itself, where they could end up in prerendered pages
- Server adapters that do not provide the address of the client no longer cause an error
- `createAgentFriendlyMiddleware` also accepts an `AgentFriendlyMiddleware` instance, so that you can register tools
