# @agent-friendly/astro

## 0.4.1

### Patch Changes

- 8cf7092: The packages only refer to addresses that belong to the project.
  - `/.well-known/agent-tools.json` no longer names a schema on `agentfriendly.dev`. The project does not own this domain, and the schema never existed
  - The package pages on npm describe the current version, and link to the documentation

- Updated dependencies [8cf7092]
  - @agent-friendly/core@0.4.1

## 0.4.0

### Minor Changes

- d9d2288: The Astro integration works, and with the options you give it.

  It registered a middleware file that the package does not export, so a project with the integration did not build. The options were ignored as well.
  - `agentFriendly({ ... })` in `astro.config.mjs` applies your options. Options that cannot be copied into the server bundle, such as functions, are reported at startup
  - Access rules no longer apply to the build itself, where they could end up in prerendered pages
  - Server adapters that do not provide the address of the client no longer cause an error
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
