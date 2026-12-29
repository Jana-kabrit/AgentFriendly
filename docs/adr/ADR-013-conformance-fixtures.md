# ADR-013: Two SDKs, One Set of Expectations

**Status**: Accepted. Complements [ADR-001](./ADR-001-languages.md)  
**Date**: December 2026

## Context

The Python SDK was written to mirror the TypeScript SDK, and drifted. It verified no signatures, had no tools, used a different token format, and in Django it took every person for an agent. The published package could not even be imported. Its tests passed, because they tested its own idea of what is right. The TypeScript tests had the same weakness: they used invented User-Agent strings that matched the code, but no real agent.

## Decision

1. Inputs and expected results that both SDKs must agree on are files in `/conformance`, which both test suites read. They come from real sources where possible: observed User-Agent strings, and the official test vectors of the standards
2. The agent database exists once. `packages/ua-database/scripts/sync-data.mjs` writes the copies that are published, and a test fails if one is outdated
3. `/e2e` installs the packed packages into real applications, because a test that imports the source code cannot notice a missing file or dependency

## Consequences

- Changing behaviour means changing a fixture, and then both SDKs
- Features that exist in one SDK only have to be named in the documentation: tasks, `converse` and Clawdentity in TypeScript
