# Architecture Decision Records

This directory contains Architecture Decision Records (ADRs) for the `@agentfriendly` SDK. Each ADR documents a significant design decision, the context that led to it, the options considered, and the rationale for the choice made.

ADRs are numbered sequentially and never deleted — superseded ADRs are marked as such and a new ADR is created for the new decision.

## Index

| ADR                                                 | Title                                                           | Status                |
| --------------------------------------------------- | --------------------------------------------------------------- | --------------------- |
| [ADR-001](./ADR-001-languages.md)                   | Language and Runtime Choice                                     | Accepted              |
| [ADR-002](./ADR-002-no-webmcp.md)                   | Exclude WebMCP from Core Scope                                  | Accepted              |
| [ADR-003](./ADR-003-x402-tollbit.md)                | x402 as Primary Monetization, TollBit as Fallback               | Accepted              |
| [ADR-004](./ADR-004-sqlite-default.md)              | SQLite as Default Analytics Storage                             | Superseded by ADR-011 |
| [ADR-005](./ADR-005-rfc9421-identity.md)            | RFC 9421 HTTP Message Signatures for Agent Identity             | Accepted              |
| [ADR-006](./ADR-006-independent-tool-versioning.md) | Independent Tool API Versioning                                 | Accepted              |
| [ADR-007](./ADR-007-middleware-first.md)            | Middleware-First Architecture                                   | Accepted              |
| [ADR-008](./ADR-008-proactive-markdown.md)          | Proactive Markdown with Configurable Trust Tier                 | Accepted              |
| [ADR-009](./ADR-009-trusted-signature-agents.md)    | Verified Means Signed by an Operator the Site Trusts            | Accepted              |
| [ADR-010](./ADR-010-x402-facilitator.md)            | Payments Are Verified by a Facilitator and Settled Last         | Accepted              |
| [ADR-011](./ADR-011-analytics-adapters.md)          | Analytics Are Off by Default, With a Webhook and an Interface   | Accepted              |
| [ADR-012](./ADR-012-markdown-conversion.md)         | One Faithful Converter, and Markdown Stays Out of Shared Caches | Accepted              |
| [ADR-013](./ADR-013-conformance-fixtures.md)        | Two SDKs, One Set of Expectations                               | Accepted              |
