# @agent-friendly/hono

## 0.4.1

### Patch Changes

- 8cf7092: The packages only refer to addresses that belong to the project.
  - `/.well-known/agent-tools.json` no longer names a schema on `agentfriendly.dev`. The project does not own this domain, and the schema never existed
  - The package pages on npm describe the current version, and link to the documentation

- Updated dependencies [8cf7092]
  - @agent-friendly/core@0.4.1

## 0.4.0

### Minor Changes

- 54d7838: Responses keep their headers, and all layers apply on every runtime.
  - Refusals and discovery files are sent with their content type, `Retry-After` and caching rules. These headers were lost
  - A converted page keeps its cookies, and no longer carries the `ETag` and length of the original HTML
  - Personal data is masked if `privacy` is enabled
  - On Cloudflare Workers, analytics are written before the isolate stops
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
