# ADR-011: Analytics Are Off by Default, With a Webhook and an Interface

**Status**: Accepted. Supersedes [ADR-004](./ADR-004-sqlite-default.md)  
**Date**: December 2026

## Context

ADR-004 made SQLite the default storage, with Postgres and ClickHouse as options. None of the three was connected to the pipeline, so no event was ever stored. Three things speak against repairing them:

- SQLite needs a native module, or a different one for each runtime, and most of the supported runtimes have no file system that lasts
- Three database drivers are much to maintain for a feature that every site connects to something else
- Writing files without being asked is a surprise in an application

## Decision

Nothing is collected until the site configures a destination: `analytics.webhookUrl`, or `analytics.adapter` with an object that has a `writeBatch` method.

## Consequences

- Storing events in a database is ten lines of the site's own code, with the driver it already uses
- There is no built-in way to query events
- Both SDKs send the same JSON, so one collector serves both
