---
title: Introduction
description: What AgentFriendly does, when it helps, and when you do not need it.
---

AI agents read websites on behalf of people: they look up documentation, compare products and fill in forms. A website built for browsers serves them badly, and gives its owner little say in what they do. AgentFriendly is a middleware for your web application that changes both.

## What it does

| Layer                                       | For agents                                          | For you                                                         |
| ------------------------------------------- | --------------------------------------------------- | --------------------------------------------------------------- |
| [0. Detection](/layers/detection)           |                                                     | You know who is asking, and how sure that is                    |
| [1. Discovery](/layers/discovery)           | They find out what the site offers                  | The files are generated from your configuration                 |
| [2. Content](/layers/content)               | Pages arrive as markdown, without menus and banners | Your routes stay as they are                                    |
| [3. Analytics](/layers/analytics)           |                                                     | You see what agents do, and which AI products send you visitors |
| [4. Access control](/layers/access-control) | They get a clear answer instead of a block page     | Rules per route, per kind of agent and per operator             |
| [5. Privacy](/layers/privacy)               |                                                     | Personal data is masked before an agent sees it                 |
| [6. Tools](/layers/tools)                   | They call functions instead of operating forms      | Input is validated before your code runs                        |
| [7. Monetization](/layers/monetization)     | They pay per request, without an account            | You are paid in USDC                                            |
| [8. Multi-tenancy](/layers/multi-tenancy)   | They can act for one of your users                  | The user decides, and can revoke it                             |

Discovery and content work without configuration. Everything else is off until you configure it.

## Trust tiers

Every request gets one of four tiers, and all other layers build on it:

| Tier              | Meaning                                                                              |
| ----------------- | ------------------------------------------------------------------------------------ |
| `human`           | A browser. Also search engines and link previews, which must see what a browser sees |
| `suspected-agent` | Asks for markdown, or sends headers that no browser sends                            |
| `known-agent`     | Its User-Agent is in the database, or it has a valid delegation token                |
| `verified-agent`  | Its operator is proven by a signature                                                |

A tier says who is asking, not what they may do. A User-Agent is only a claim that anyone can make, so use `verified-agent` where it matters who it really is.

## Do you need it?

**Only markdown?** If your site is behind Cloudflare, its [Markdown for Agents](https://developers.cloudflare.com/fundamentals/reference/markdown-for-agents/) does that without any code. For a Next.js site, `@vercel/agent-readability` is a smaller package.

**More than markdown?** AgentFriendly is for applications that have to decide what agents may see and do: which routes are open to them, what personal data they get, what they pay for, and on whose behalf they act. It makes these decisions inside your application, where your users and your data are, and it does not depend on a hosting provider.

## What it cannot do

- **Recognize an agent that drives a real browser** and does not say so. Its requests look like those of a person.
- **Stop someone who wants to hide.** Rules apply to clients that are recognized as agents. Protect private data with authentication, as you would without agents.
- **Reach requests that your cache answers.** See [caching](/layers/content#caching).

## Next steps

- [Quick start](/guides/quick-start): add it to your application
- [How it works](/guides/how-it-works): what happens to a request
