---
title: "Layer 2: Content"
description: How HTML pages become markdown for agents.
---

When an agent requests a page, your route handler renders HTML as always, and the middleware turns it into markdown. Your code does not change.

## What the agent receives

```http
HTTP/1.1 200 OK
Content-Type: text/markdown; charset=utf-8
Content-Signal: ai-train=no, ai-input=yes, search=yes
Vary: Accept
Cache-Control: private
X-Markdown-Tokens: 512

---
title: "Pricing"
description: "Plans for teams of every size"
---

# Pricing
…
```

- **Main content only.** Scripts, navigation, footers, dialogs and cookie banners are removed. The result is the `<main>` element, or the `<article>` if there is exactly one, or the whole body.
- **Nothing else is left out.** Lists, tables, code blocks and images stay, and links become absolute. Agents and people should see the same content: serving them different facts is cloaking, and agents will learn to distrust sites that do.
- **The page as it is sent.** JavaScript does not run. Content that only appears in the browser is missing, as it is for most agents today.

If a page cannot be converted, or is longer than a million characters, the agent gets the HTML.

## Who gets it

An agent that asks with `Accept: text/markdown` always gets markdown. For agents that do not ask, `detection.proactiveMarkdown` decides:

| Value               | Markdown without asking for               |
| ------------------- | ----------------------------------------- |
| `"known"` (default) | Known and verified agents                 |
| `"suspected"`       | Also clients that only look like an agent |
| `"verified"`        | Verified agents                           |
| `false`             | Nobody                                    |

Paths with an `api` segment and paths that end in `.json` are never converted.

## Adjust the result

```typescript
createAgentFriendlyMiddleware({
  content: {
    stripSelectors: [".newsletter", "#chat-widget"],
    excludeFromMarkdown: ["/legal/**"],
  },
});
```

See the difference with the command line tool:

```bash
npx @agent-friendly/cli preview http://localhost:3000/docs
```

## Content signals

The `Content-Signal` header tells AI companies what they may use the content for, as [contentsignals.org](https://contentsignals.org) describes. It is a statement of your terms, not a barrier.

```typescript
createAgentFriendlyMiddleware({
  content: {
    signals: {
      "ai-train": false, // Training models
      "ai-input": true, // Answering a question right now
      search: true, // Building a search index
    },
  },
});
```

## Caching

The same URL now has two versions. Two headers keep caches from mixing them up:

- HTML pages get `Vary: Accept`
- Converted and masked responses get `Cache-Control: private`, because several CDNs ignore `Vary` and would serve markdown to people. A stricter header of yours stays as it is.

What this cannot solve: when a CDN has your HTML page in its cache, it answers agents from there, and the middleware never sees the request. If agents should always reach your application, bypass the cache for requests with `Accept: text/markdown` or a known agent's User-Agent.

## Compression

A compressed response cannot be converted. Compression has to run after this middleware, which means that you register it before in Express, Django and Flask, and after in FastAPI. If the order is wrong, the agent gets the page unchanged, and a warning is logged.

## Options

| Option                | Default | Description                                                      |
| --------------------- | ------- | ---------------------------------------------------------------- |
| `markdown`            | `true`  | Whether to convert pages at all                                  |
| `stripSelectors`      | `[]`    | CSS selectors to remove, in addition to the built-in ones        |
| `excludeFromMarkdown` | `[]`    | Path patterns to leave as HTML                                   |
| `signals`             |         | See [content signals](#content-signals)                          |
| `tokenHeader`         | `true`  | Whether to send an estimate of the tokens as `X-Markdown-Tokens` |
