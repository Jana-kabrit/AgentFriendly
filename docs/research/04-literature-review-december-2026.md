# Literature Review: What Changed Since March 2026

**Date**: 29 December 2026. Follows the [review of March 2026](./01-literature-review.md), which the design was based on.

## The question

Does AgentFriendly still have the added value it had in March?

## The answer

**Not where it used to be.** In March, the headline was "one middleware that turns your site into markdown and discovery files". Today that is a commodity: Cloudflare offers it at the edge, Vercel offers it as a package that is installed 47,000 times a week, and several smaller packages do the same.

**There is value left, but it is somewhere else.** Nobody else offers one library that decides, inside an application, who an agent is, what it may see, what it pays, on whose behalf it acts, and which functions it may call, without depending on a hosting provider, for TypeScript and Python. That is Layers 0, 4, 5, 6, 7 and 8. They were also the layers that did not work: until version 0.3.0, signatures were never verified, forged payments were accepted, and tools could not be called.

So the honest position is: markdown gets you into the comparison, and the trust layer has to win it.

## How this review was done

- **Checked directly**: package registries (npm download counts of 29 December 2026), the source code of competing packages, IETF drafts and Cloudflare's documentation through their GitHub mirrors, and the x402 specification
- **Second-hand**: everything about traffic, adoption and roadmaps comes from the articles and reports that are linked. Several are from vendors that sell something in this area. Treat single numbers as an order of magnitude

## Layer by layer

### Content (Layer 2): a commodity

| Offer                                                                                                           | What it does                                                              | Limits                                 |
| --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | -------------------------------------- |
| [Cloudflare Markdown for Agents](https://developers.cloudflare.com/fundamentals/reference/markdown-for-agents/) | Converts at the edge when the client asks for it                          | Sites on Cloudflare, from the Pro plan |
| [`@vercel/agent-readability`](https://www.npmjs.com/package/@vercel/agent-readability)                          | Middleware for Next.js, SvelteKit and Nuxt. About 47,000 downloads a week | Markdown only                          |
| `nuxt-agent-discovery`                                                                                          | Discovery files for Nuxt. About 42,000 downloads a week                   | Nuxt only                              |
| `markdown-for-agents`, `whoasks`                                                                                | Conversion, detection. About 5,000 downloads a week each                  | One layer each                         |
| `@agent-friendly/core`                                                                                          | 19 downloads a week                                                       |                                        |

- Among the largest 200,000 sites, [3.9% serve markdown](https://blog.cloudflare.com/agent-readiness/) when asked, and 4% publish Content Signals ([summary](https://arcoventure.studio/blog/cloudflare-measured-the-agent-readiness-gap)). The practice is still rare, but the tools are not
- Claude Code, Cursor, OpenCode and GitHub Copilot [send `Accept: text/markdown`](https://acceptmarkdown.com/status). In March it was three agents
- A study measured that agents finish tasks with [about a third of the tokens and five times faster](https://arxiv.org/abs/2511.23281) when they get text or an API instead of HTML
- A new risk: [serving agents something else than people](https://arxiv.org/abs/2611.38549) is being studied as "agent-targeted cloaking". A converter has to be faithful, or the whole practice loses trust

**Consequence**: conversion has to be as good as the others', but it is not a reason to choose this SDK. It now keeps tables, lists and all of the content, works the same in every runtime, and never puts markdown into shared caches.

### Identity (Layer 0): the standard has arrived

- [Web Bot Auth](https://datatracker.ietf.org/group/webbotauth/) is an IETF working group. Its [protocol draft](https://www.ietf.org/archive/id/draft-ietf-webbotauth-httpsig-protocol-01.html) is at version 01 of 29 October 2026. The reference library `web-bot-auth` has 269,000 downloads a week
- ChatGPT agent signs its requests. Google-Agent experiments with it, and Amazon Bedrock AgentCore can be told to ([overview](https://arcjet.com/learn/web-bot-auth), [guide](https://aibots.kaderagha.com/guides/web-bot-auth)). Most crawlers still do not
- A signature proves who holds a key. Whether to trust them stays a decision of the site
- Clawdentity, which the design also supports, now focuses on messages between agents, and its last release is from February

**Consequence**: the layer is rebuilt on the current draft and the reference library, tested with the official vectors, and only accepts operators that the site trusts.

### Payments (Layer 7): x402 won the first round

- [x402](https://github.com/x402-foundation/x402) released version 2 in December 2025 with new headers and a mandatory facilitator, and moved to a foundation at the Linux Foundation. `@x402/core` has 938,000 downloads a week
- The Machine Payments Protocol (`mppx`, 655,000 downloads a week) is a [serious second option](https://agenticcommerceatlas.com/learn/x402-vs-mpp/), with card payments and sessions ([comparison](https://www.dwellir.com/blog/x402-vs-mpp-machine-payment-protocols))
- Cloudflare's pay per crawl [is still in beta](https://snowplow.io/learn/http-402-pay-per-crawl)

**Consequence**: version 1, which the SDK implemented, is obsolete, and checking payments without a facilitator was never safe. The layer now implements version 2 and is tested against the official client.

### Discovery (Layer 1): files that few agents read

- `llms.txt` is common, but [97% of the files got no request from an AI crawler](https://www.llms.blog/posts/fourteen-million-llms-txt-files-four-hundred-readers) in a study of May 2026, and Google does not use it ([evidence](https://www.digitalapplied.com/blog/llms-txt-in-practice-adoption-evidence-2026)). Coding assistants are the readers that count
- No evidence was found that any widely used agent reads the manifest of the [Agent Handshake Protocol](https://github.com/AHP-Organization/agent-handshake-protocol) or `webagents.md`
- MCP is what agents use for tools. Its [server cards](https://github.com/modelcontextprotocol/modelcontextprotocol/issues/1649) for discovery are still being discussed, and fewer than 15 of the largest 200,000 sites have one
- Agent2Agent uses `/.well-known/agent-card.json`

**Consequence**: the files stay, because they cost nothing, but the documentation no longer promises that they bring agents to a site.

### Tools (Layer 6): MCP is the common language

- [WebMCP](https://www.spronta.com/blog/state-of-webmcp-july-2026/), which [ADR-002](../adr/ADR-002-no-webmcp.md) postponed until Chrome ships it, is still an [origin trial](https://mcpplaygroundonline.com/blog/what-is-webmcp). The decision to wait was right
- Agents call tools through MCP. The endpoints of this SDK are plain HTTP with JSON Schema, which an agent has to be told about

**Consequence**: serving the registered tools over MCP as well is the most valuable addition that this review found.

### Access and usage rules (Layer 4)

- [AIPREF](https://www.ietf.org/archive/id/draft-ietf-aipref-attach-05.html) at the IETF is to standardize what Content Signals express, but has no consensus on its vocabulary yet
- [Really Simple Licensing](https://en.wikipedia.org/wiki/Really_Simple_Licensing) 1.0 was published in December 2025 and describes licenses in `robots.txt`
- Traffic keeps growing: DataDome counted [25 billion requests of AI agents](https://www.helpnetsecurity.com/2026/10/19/datadome-ai-agent-traffic-report/) in the third quarter of 2026, after 17.7 billion in the second. Bots make up [about a third](https://technologychecker.io/blog/bot-traffic-statistics) of web requests

### Privacy, tenants, analytics (Layers 5, 8, 3)

No library was found that masks personal data for agents, or that scopes them to a user, as part of the same middleware. The parts exist elsewhere: identity providers issue tokens for agents, and data loss prevention products mask data. Analytics of agent traffic are offered by [Known Agents](https://knownagents.com) (formerly Dark Visitors), Cloudflare and Vercel.

## What to do about it

Done with this review:

1. Layers 0 and 7 follow the current standards, and are tested against the official vectors and client
2. Positioning: the documentation names the alternatives, and says when they are the better choice

Worth doing next, in this order:

| Idea                                                 | Why                                                                   | When                                      |
| ---------------------------------------------------- | --------------------------------------------------------------------- | ----------------------------------------- |
| Serve the registered tools over MCP                  | It is what agents speak. The registry has everything that is needed   | Now                                       |
| Shared stores for rate limits, revocations and tasks | Everything in memory is per process, which larger sites outgrow first | Now                                       |
| Adapters for SvelteKit and Fastify                   | Small effort on the shared core                                       | On demand                                 |
| MPP as a second way to pay                           | Reaches agents without a crypto wallet                                | When agents ask for it                    |
| AIPREF's header next to Content Signals              | It will be the standard                                               | When the working group agrees             |
| WebMCP, MCP server cards                             | See above                                                             | When Chrome and the MCP project ship them |

Worth questioning: the Agent Handshake Protocol, `webagents.md` and Clawdentity have no visible users. They are cheap to keep, but each one is code, documentation and a promise.

## What this means for each explainer

The [explainers](../landscape) describe March 2026. What has changed:

| Explainer                                                                                                 | December 2026                                                   |
| --------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| [01 Content negotiation](../landscape/01-content-negotiation.md)                                          | GitHub Copilot sends the header as well                         |
| [02 llms.txt](../landscape/02-llms-txt.md)                                                                | Rarely read by crawlers                                         |
| [03 robots.txt](../landscape/03-robots-txt-ai.md)                                                         | AIPREF and RSL are new                                          |
| [04 WebMCP](../landscape/04-webmcp.md)                                                                    | Still an origin trial. The API is now `document.modelContext`   |
| [05 webagents.md](../landscape/05-webagents-md.md), [06 AHP](../landscape/06-agent-handshake-protocol.md) | No sign of adoption                                             |
| [07 Dark Visitors](../landscape/07-dark-visitors.md)                                                      | Renamed Known Agents                                            |
| [08 Cloudflare](../landscape/08-cloudflare-markdown-agents.md)                                            | Unchanged in principle, and widely available                    |
| [09 x402](../landscape/09-x402-monetization.md)                                                           | Version 2 replaced the headers and the way payments are checked |
| [11 Agent identity](../landscape/11-agent-identity-verification.md)                                       | Web Bot Auth at the IETF is the standard to follow              |
