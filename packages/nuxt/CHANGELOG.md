# @agent-friendly/nuxt

## 0.4.1

### Patch Changes

- 8cf7092: The packages only refer to addresses that belong to the project.
  - `/.well-known/agent-tools.json` no longer names a schema on `agentfriendly.dev`. The project does not own this domain, and the schema never existed
  - The package pages on npm describe the current version, and link to the documentation

- Updated dependencies [8cf7092]
  - @agent-friendly/core@0.4.1

## 0.4.0

### Minor Changes

- 69831d1: The Nuxt module can be installed, and works with Nuxt 3 and 4.

  The package named files as its entry points that were never part of it, so adding the module stopped the application.
  - Pages and API routes are converted and masked, however they are sent
  - This works on a Node.js server and on platforms such as AWS Lambda, Netlify and Cloudflare
  - Requests of the application to itself, for example `$fetch` during rendering, are not taken for an agent
  - New entry point `@agent-friendly/nuxt/server` for server code, with `createH3Middleware` and `getAgentContext(event)`
  - Options that cannot be copied into the server, such as functions, are reported at startup

  **Migration:** import `createH3Middleware`, `issueDelegationToken` and the other server functions from `@agent-friendly/nuxt/server`. Remove `defineAgentFriendlyHandler`: the middleware converts the pages itself.

### Patch Changes

- Updated dependencies [3f4e886]
- Updated dependencies [b6caa9a]
- Updated dependencies [3f9a4dd]
- Updated dependencies [c5f6381]
- Updated dependencies [9df0322]
- Updated dependencies [a8c7c07]
- Updated dependencies [1b6e634]
- Updated dependencies [ad04a26]
- Updated dependencies [586c351]
- Updated dependencies [c920b3f]
- Updated dependencies [655f323]
- Updated dependencies [11dad01]
- Updated dependencies [aeb2521]
- Updated dependencies [0a98a32]
  - @agent-friendly/core@0.4.0

## 0.3.0

### Minor Changes

- ced278b: Bug Fixes

### Patch Changes

- Updated dependencies [ced278b]
  - @agent-friendly/core@0.3.0

## 0.2.0

### Minor Changes

- 6197b52: Initial public release

### Patch Changes

- Updated dependencies [6197b52]
  - @agent-friendly/core@0.2.0
