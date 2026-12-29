---
title: "Layer 0: Detection"
description: How a request is classified as a person, a suspected, a known or a verified agent.
---

Detection gives every request a [trust tier](/reference/trust-tier). All other layers build on it.

## Signals

The highest tier that any signal earns wins.

| Signal              | Fires when                                                             | Tier              |
| ------------------- | ---------------------------------------------------------------------- | ----------------- |
| `rfc9421-signature` | The request has a valid signature from an operator you trust           | `verified-agent`  |
| `clawdentity-ait`   | The request has a valid identity token from a registry you chose       | `verified-agent`  |
| `delegation-token`  | The request has a valid [token](/layers/multi-tenancy) from your users | `known-agent`     |
| `ua-database`       | The User-Agent is in the database                                      | `known-agent`     |
| `accept-header`     | The client asks for markdown, or for `application/agent+json`          | `suspected-agent` |
| `header-heuristics` | The headers have gaps that no browser leaves                           | `suspected-agent` |

### Accept header

Browsers never name `text/markdown`, so a client that does is an agent, if it ranks markdown at least as high as HTML. A wildcard such as `*/*` says nothing: browsers send it for scripts and `fetch()` calls.

### User-Agent database

[`@agent-friendly/ua-database`](https://github.com/Jana-kabrit/AgentFriendly/tree/main/packages/ua-database) lists known agents by product token, such as `GPTBot` or `Claude-User`. The token is found anywhere in the User-Agent, because agents rarely start with it:

```text
Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.3; +https://openai.com/gptbot)
```

Search engine crawlers and link previews, such as Googlebot and Slackbot, are in the database as `traditional-crawler`. They are treated as `human` on purpose: search engines penalize sites that serve them something else than browsers.

Add your own agents by the start of their User-Agent:

```typescript
createAgentFriendlyMiddleware({
  detection: { customAgents: ["acme-assistant/"] },
});
```

### Header heuristics

Programs that do not name themselves often leave headers out. No single gap is conclusive, so each has a weight, and the total must reach 3:

| Gap                                                         | Weight |
| ----------------------------------------------------------- | ------ |
| Has a header of an agent framework, such as `x-mcp-session` | 3      |
| No `Accept-Language`                                        | 2      |
| The User-Agent does not look like a browser                 | 2      |
| `Accept` is missing or only `*/*`                           | 1      |
| No `Sec-Fetch-*` headers                                    | 1      |

Real browsers stay below 3, also on a first visit without cookies and over plain HTTP.

:::caution
Your own services and mobile apps can look like agents. If they call the same application, add an exception for them, or set `headerHeuristics: false`.
:::

## Verified agents

A User-Agent proves nothing. Some agents therefore sign their requests, following [Web Bot Auth](https://datatracker.ietf.org/group/webbotauth/), which the IETF is standardizing on top of RFC 9421. ChatGPT agent does, and Google-Agent is rolling it out.

A signature proves who controls the key, and anyone can create a key. So you decide whose signatures count:

```typescript
createAgentFriendlyMiddleware({
  // The public address of your site. No agent is verified without it.
  discovery: { siteUrl: "https://shop.example" },
  detection: {
    // This replaces the default list, which is chatgpt.com and agent.bot.goog.
    trustedSignatureAgents: ["chatgpt.com", "agent.bot.goog", "agents.partner.example"],
  },
});
```

The public keys are fetched from the operator's well-known directory and cached for an hour. Keys of operators that are not on the list are never fetched, so a request cannot make your server call an arbitrary address.

[Clawdentity](https://github.com/vrknetha/clawdentity) identity tokens are accepted if you set `clawdentityRegistryUrl`, in the TypeScript SDK only. The registry can vouch for any agent, so choose one that you trust.

:::note[Why your address is needed]
An agent signs a request for one site. That site could send the same request to yours, and pretend that you are the site it was made for. So a signature only counts if it was made for `siteUrl`. If your site has several host names, redirect all of them to this one.
:::

## Options

| Option                   | Default                         | Description                                                              |
| ------------------------ | ------------------------------- | ------------------------------------------------------------------------ |
| `proactiveMarkdown`      | `"known"`                       | Which agents get markdown without asking. See [content](/layers/content) |
| `customAgents`           | `[]`                            | User-Agent prefixes to recognize in addition                             |
| `headerHeuristics`       | `true`                          | Whether unusual headers make a client a suspected agent                  |
| `agentJsonAcceptHeader`  | `true`                          | Whether `Accept: application/agent+json` counts as a signal              |
| `trustedSignatureAgents` | `chatgpt.com`, `agent.bot.goog` | Host names, or `https` URLs of key directories                           |
| `clawdentityRegistryUrl` |                                 | Registry whose identity tokens are accepted                              |

## Try it

```bash
npx @agent-friendly/cli test-detection --ua "GPTBot/1.3"
npx @agent-friendly/cli test-detection --ua "curl/8.9" --accept "text/markdown"
```
