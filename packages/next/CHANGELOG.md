# @agent-friendly/next

## 0.4.1

### Patch Changes

- 8cf7092: The packages only refer to addresses that belong to the project.
  - `/.well-known/agent-tools.json` no longer names a schema on `agentfriendly.dev`. The project does not own this domain, and the schema never existed
  - The package pages on npm describe the current version, and link to the documentation

- Updated dependencies [8cf7092]
  - @agent-friendly/core@0.4.1

## 0.4.0

### Minor Changes

- 6d0bce1: Agents receive every page as markdown, not only route handlers.

  Next.js does not let middleware change the body of a page. When an agent needs a different body, the adapter now requests the page from your application, rewrites it and answers with the result. People's requests continue to the page as usual.
  - The adapter builds for the Edge Runtime and works with Next.js 14 to 16, where the file is called `proxy.ts`
  - `withAgentFriendly` applies all layers to a single route handler, passes on the route parameters, and also works without a middleware file. It never converted anything before
  - A visit to a wrapped route handler is counted once in analytics, also if the middleware is active
  - Links in discovery files use the public host name instead of `localhost:3000`
  - `createAgentFriendlyMiddleware` also accepts an `AgentFriendlyMiddleware` instance, so that you can register tools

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
