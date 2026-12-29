# Architecture

How the code is organized, and the rules it follows. What each layer does for a user of the SDK is in the [documentation](https://jana-kabrit.github.io/AgentFriendly/guides/how-it-works/).

The two SDKs have the same structure. Paths below are those of the TypeScript core, `packages/core/src`. The Python files in `python_sdk/agentfriendly` have the same names in `snake_case`.

## Two steps

A framework adapter translates its request into an `AgentRequest` and calls the core twice:

```text
adapter                                   core
───────                                   ────
request ──► AgentRequest ───────────────► process()
                                            identify()         detection/, multitenancy/
                                            discovery file?    discovery/
                                            access, rate limit access/
                                            payment            monetization/
                                            tool call          tools/
            ProcessResult ◄───────────────
              ├─ earlyResponse ──► send it, done
              └─ instructions ──► call the route handler
response ───────────────────────────────► finalize()
                                            markdown           content/
                                            masking            privacy/
                                            settle the payment monetization/
response ◄──────────────────────────────  the finished response
```

`middleware.ts` is the only file that knows the order of the layers. Each layer is a function or class that takes the `AgentContext` and its own section of the configuration. Layers share only helpers, such as path patterns and the masking of fields.

`ProcessResult` separates deciding from doing. All decisions about a request are made before the route handler runs, and `instructions` says what is left to do afterwards. An adapter therefore contains no logic about agents.

## Rules

These are properties that tests enforce. A change that breaks one of them needs a decision record.

1. **People get what they got before.** Except for `Vary: Accept` on HTML, nothing changes for them.
2. **Everything that comes from a client is a claim**, except a verified signature, a valid delegation token, and a payment that the facilitator confirmed. A claimed name never lifts a restriction.
3. **The server never fetches an address that a request supplies.** Key directories are fetched only for operators that the site trusts ([ADR-009](../adr/ADR-009-trusted-signature-agents.md)).
4. **Paths are normalized once**, in `request.ts`, and all rules match the normalized path. Otherwise `/%61dmin` would reach what `/admin` protects.
5. **Converted, masked and paid responses never enter a shared cache** ([ADR-012](../adr/ADR-012-markdown-conversion.md)).
6. **Money moves last**, after a successful response ([ADR-010](../adr/ADR-010-x402-facilitator.md)).
7. **Responses that need no change are not collected.** `needsBody()` decides, so that streams stay streams.
8. **A misconfigured layer fails at startup**, not silently at the first request.
9. **What a client can make the server remember is bounded**: tracked keys of the rate limiter, tasks, body sizes, key directories.

## Where to find things

| File                                   | Responsibility                                                              |
| -------------------------------------- | --------------------------------------------------------------------------- |
| `middleware.ts`                        | Order of the layers. `process()`, `finalize()`, and `handle()` for both     |
| `request.ts`, `response.ts`            | Normalized requests. Rewriting of responses and their headers               |
| `node.ts`                              | Requests and responses of Node.js, for Express and Nuxt                     |
| `config.ts`                            | Defaults and validation                                                     |
| `detection/pipeline.ts`                | Collects the signals and resolves the trust tier                            |
| `detection/signal-*.ts`                | One file per signal                                                         |
| `detection/verifier-web-bot-auth.ts`   | Signatures. `signature-directory.ts` fetches and caches the keys            |
| `discovery/generators.ts`, `router.ts` | Content of the discovery files, and when they are served                    |
| `content/negotiator.ts`                | Who gets markdown. `html-to-markdown.ts` converts                           |
| `access/path-patterns.ts`              | Glob patterns for all layers that have path rules                           |
| `access/policy-engine.ts`              | Access rules. `rate-limiter.ts` counts                                      |
| `privacy/masker.ts`                    | Masking of text and JSON. `pii-patterns.ts` has the patterns                |
| `tools/registry.ts`, `endpoints.ts`    | Tools and their versions, and the HTTP endpoints. `task-queue.ts` for tasks |
| `monetization/x402.ts`                 | The payment protocol. `facilitator.ts` talks to the facilitator             |
| `multitenancy/token-issuer.ts`         | Delegation tokens                                                           |
| `analytics/collector.ts`               | Buffers events and writes them in batches                                   |

## Differences between the SDKs

- Python adapters receive the _changes_ to a response instead of a finished response, because Django and Flask represent cookies as objects
- Python runs blocking code, such as tools that use the Django ORM, in the thread of the request if there is one, and otherwise in a worker thread. `threads.py` does this with `asgiref`
- Python has no tasks, no `converse` endpoint and no Clawdentity

## How it is tested

| Where                                             | What                                                                                 |
| ------------------------------------------------- | ------------------------------------------------------------------------------------ |
| [`conformance/`](../../conformance)               | Inputs and expected results that both SDKs read. A change in one fails the other     |
| `packages/*/tests`, `python_sdk/tests`            | Each layer, the layers together, and each adapter in an application of its framework |
| `packages/core/tests/monetization/x402-interop.*` | The payment layer against the official x402 client and facilitator                   |
| [`e2e/`](../../e2e)                               | The packed packages, installed into real applications of each framework, over HTTP   |
| `e2e/check_docs.mjs`, `test_documentation.py`     | Every sample in the documentation                                                    |

## History

The [design documents of March 2026](../archive/design-march-2026) describe the plan. The code differs from them in many places.
