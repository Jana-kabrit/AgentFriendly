---
title: "Layer 1: Discovery"
description: The files that tell agents what your site offers.
---

The middleware serves these files, generated from your configuration and your [tools](/layers/tools):

| Path                               | For                                                                                                                    |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `/llms.txt`                        | An overview for language models, in the format of [llmstxt.org](https://llmstxt.org)                                   |
| `/.well-known/agent-tools.json`    | All tools with their JSON Schema                                                                                       |
| `/.well-known/agent-tools/v1.json` | The same, for one major version of the tools                                                                           |
| `/webagents.md`                    | The tools as readable signatures                                                                                       |
| `/.well-known/agent.json`          | A manifest of the [Agent Handshake Protocol](https://github.com/AHP-Organization/agent-handshake-protocol) (draft 0.1) |

They are public. People and agents get the same files, whatever your access rules say.

:::note
How much this helps depends on the agent. Coding assistants use `llms.txt`; the crawlers of AI companies rarely request it. The other formats are drafts with few users so far. They cost you nothing, but do not count on them to bring agents to your site.
:::

## llms.txt

```typescript
createAgentFriendlyMiddleware({
  discovery: {
    siteUrl: "https://shop.example",
    llmsTxt: {
      title: "Example Shop",
      description: "Shoes for every occasion, with free returns.",
      manualEntries: [
        { url: "/docs", title: "Documentation", description: "How ordering works" },
        { url: "/sizes", title: "Size guide", description: "Sizes by region", section: "Help" },
      ],
    },
  },
});
```

This becomes:

```markdown
# Example Shop

> Shoes for every occasion, with free returns.

## Pages

- [Documentation](https://shop.example/docs): How ordering works

## Help

- [Size guide](https://shop.example/sizes): Sizes by region

## Agent Discovery

- [Agent Manifest](https://shop.example/.well-known/agent.json): Agent Handshake Protocol manifest
- [Tool Definitions](https://shop.example/.well-known/agent-tools.json): JSON Schema definitions of all tools
- [Tool Signatures](https://shop.example/webagents.md): Readable list of all tools
```

Registered tools get a section of their own.

## Your own files

If you have a hand-written `llms.txt`, switch the generated one off. The request then reaches your application:

```typescript
createAgentFriendlyMiddleware({
  discovery: { llmsTxt: false, webagentsMd: false },
});
```

## Caching

Without `siteUrl`, links are built from the host name in the request. A client can send any name, so these files are marked `private`: a shared cache must not store them. Set `siteUrl`, and CDNs may cache them for up to an hour.

## robots.txt

The middleware does not serve `robots.txt`, because that would replace the rules you have for search engines. It can generate the part for AI agents from your [access rules](/layers/access-control#robotstxt).

## Options

| Option             | Default               | Description                                                                                          |
| ------------------ | --------------------- | ---------------------------------------------------------------------------------------------------- |
| `siteUrl`          | Origin of the request | Public address of your site, for links. [Verified agents](/layers/detection#verified-agents) need it |
| `llmsTxt`          | `{}`                  | `title`, `description` and `manualEntries`, or `false`                                               |
| `agentTools`       | `true`                | Whether to serve the tool definitions                                                                |
| `webagentsMd`      | `true`                | Whether to serve `/webagents.md`                                                                     |
| `agentJson`        | `true`                | Whether to serve the manifest                                                                        |
| `converseEndpoint` |                       | Answers questions sent to `POST /agent/converse`. In the TypeScript SDK only                         |
