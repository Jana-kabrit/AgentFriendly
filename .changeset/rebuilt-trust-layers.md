---
"@agent-friendly/core": minor
"@agent-friendly/ua-database": minor
"@agent-friendly/express": minor
"@agent-friendly/hono": minor
"@agent-friendly/next": minor
"@agent-friendly/nuxt": minor
"@agent-friendly/astro": minor
"@agent-friendly/cli": minor
---

Make every layer do what it says, on the standards of December 2026.

**Update soon if you use access rules, payments or signatures.** In version 0.3.0:

- Access rules could be bypassed by writing a path differently, such as `/%61dmin`, `//admin` or `/Admin`
- Any JSON document with the right wallet and amount was accepted as a payment
- A request could make the server fetch an address of the client's choice
- A forged host name could end up in the discovery files that a CDN stores. They are now `private` until you set `discovery.siteUrl`

**Fixed**

- GPTBot, ClaudeBot, ChatGPT-User and most other agents are recognized. Their names were only looked for at the beginning of the User-Agent
- People are no longer taken for agents, such as everyone who uses Chrome on Linux, or Firefox on a first visit
- Signatures are verified, following the IETF's Web Bot Auth, for operators you trust
- Payments use x402 version 2 and are verified and settled by a facilitator
- Tools can be registered and called. The endpoints, masking and analytics are connected to the pipeline
- HTML is converted with its tables, links and code blocks. Converted pages never enter shared caches
- The adapters for Nuxt and Astro can be imported. The one for Next.js can be built, and also converts pages, not only route handlers
- The command line tool accepts the documented options, and has exit codes

**Changed**

| Before                                                              | Now                                                                                                 |
| ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `analytics.storage`, `connectionString`, `enabled`                  | `analytics.webhookUrl` or `analytics.adapter` with a `writeBatch` method                            |
| `monetization` without a facilitator                                | `monetization.facilitator` is required                                                              |
| `monetization.fallback: "tollbit"`                                  | `monetization.tollbit.paywallSubdomain`                                                             |
| Any valid signature                                                 | `detection.trustedSignatureAgents`, by default ChatGPT agent and Google-Agent                       |
| Clawdentity always on                                               | `detection.clawdentityRegistryUrl`                                                                  |
| `minAgentTier: "known-agent"`                                       | `"suspected-agent"` is the default, and the option is now applied                                   |
| `multiTenancy.tokenSecret` of any length                            | At least 32 bytes                                                                                   |
| Express: `createAgentFriendlyMiddleware` only takes a configuration | It also takes an `AgentFriendlyMiddleware` with registered tools. The same is true for all adapters |
| Search engines and link previews as agents                          | Category `traditional-crawler`, treated like people                                                 |

**Removed**, because they never had an effect: `detection.requestPatternAnalysis`, `content.mdUrlSuffix`, `discovery.llmsTxt.excludeRoutes`, `privacy.nerEnabled`, `privacy.reversibleTokenization`, `multiTenancy.ormAdapter` and `multiTenancy.authorizationPagePath`.
