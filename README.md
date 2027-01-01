<div align="center">
  <img src="docs-site/src/assets/logo.png" alt="AgentFriendly SDK" width="200" />

  <h1>AgentFriendly SDK</h1>

  <p>
    Serve AI agents well, and decide what they may see, do and pay for.<br/>
    One middleware in your own application. No changes to your routes.
  </p>

  <p>
    <a href="https://jana-kabrit.github.io/AgentFriendly/"><img src="https://img.shields.io/badge/docs-agentfriendly-6366f1" alt="Documentation" /></a>
    <a href="https://www.npmjs.com/package/@agent-friendly/core"><img src="https://img.shields.io/npm/v/@agent-friendly/core?label=%40agent-friendly%2Fcore&color=0ea5e9" alt="npm version" /></a>
    <a href="https://pypi.org/project/agentfriendly/"><img src="https://img.shields.io/pypi/v/agentfriendly?color=22c55e" alt="PyPI version" /></a>
    <img src="https://img.shields.io/badge/TypeScript-5-3178c6" alt="TypeScript" />
    <img src="https://img.shields.io/badge/Python-3.11%2B-f7d447" alt="Python" />
    <a href="https://github.com/Jana-kabrit/AgentFriendly/actions/workflows/ci.yml"><img src="https://github.com/Jana-kabrit/AgentFriendly/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI" /></a>
    <img src="https://img.shields.io/badge/license-MIT-6366f1" alt="MIT License" />
  </p>
</div>

---

## Why

AI agents read websites on behalf of people. A website built for browsers serves them badly: menus, banners and scripts cost them tokens and tell them nothing. And it leaves you without a say: you do not see who they are, what they do, or what they take.

AgentFriendly is a middleware that changes both. It recognizes agents, gives them your pages as markdown, and applies your rules. People get exactly the pages they got before.

| Layer                | What it does                                                                                                                            |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| **0. Detection**     | Classifies each request as a person, a suspected, a known or a verified agent. Verified means signed, following the IETF's Web Bot Auth |
| **1. Discovery**     | Serves `llms.txt`, `agent-tools.json`, `webagents.md` and `agent.json`, generated from your configuration and tools                     |
| **2. Content**       | Converts your HTML pages to markdown for agents, with the headers that keep caches from mixing up the versions                          |
| **3. Analytics**     | Reports what agents do, and which AI products send you visitors, to a webhook or your own backend                                       |
| **4. Access**        | Closes routes to agents, refuses kinds of agents or operators, and limits request rates                                                 |
| **5. Privacy**       | Masks email addresses, phone numbers, card numbers and more in what agents receive                                                      |
| **6. Tools**         | Turns functions into endpoints that agents can discover and call, with validated input                                                  |
| **7. Monetization**  | Charges agents per request in USDC, with x402 version 2                                                                                 |
| **8. Multi-tenancy** | Lets a user authorize an agent to act for them, with a token that expires and can be revoked                                            |

Discovery and content work without configuration. Everything else is off until you configure it.

### When you do not need it

If all you want is markdown for agents, there are simpler ways: [Cloudflare](https://developers.cloudflare.com/fundamentals/reference/markdown-for-agents/) does it for sites on its network, and [`@vercel/agent-readability`](https://www.npmjs.com/package/@vercel/agent-readability) for Next.js. AgentFriendly is for applications that also have to decide what agents may see and do, inside the application, on any host, in TypeScript or Python. The [literature review](./docs/research/04-literature-review-december-2026.md) compares the alternatives.

---

## Quick start

### Express

```bash
npm install @agent-friendly/express
```

```typescript
import express from "express";
import { createAgentFriendlyMiddleware } from "@agent-friendly/express";

const app = express();
app.use(createAgentFriendlyMiddleware({ access: { deny: ["/admin/**"] } }));

app.get("/docs", (_request, response) => {
  response.send("<html><body><h1>Docs</h1></body></html>"); // Agents receive markdown.
});
```

### Next.js

```bash
npm install @agent-friendly/next
```

Create `proxy.ts` (Next.js 16) or `middleware.ts` (14 and 15) next to your `app` directory:

```typescript
import { createAgentFriendlyMiddleware } from "@agent-friendly/next";

export default createAgentFriendlyMiddleware({ access: { deny: ["/admin/**"] } });

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
```

### FastAPI

```bash
pip install "agentfriendly[fastapi]"
```

```python
from fastapi import FastAPI
from agentfriendly import AccessConfig, AgentFriendlyConfig
from agentfriendly.adapters.fastapi import AgentFriendlyMiddleware

app = FastAPI()
app.add_middleware(
    AgentFriendlyMiddleware,
    config=AgentFriendlyConfig(access=AccessConfig(deny=["/admin/**"])),
)
```

There are also adapters for [Hono](https://jana-kabrit.github.io/AgentFriendly/frameworks/hono/), [Nuxt](https://jana-kabrit.github.io/AgentFriendly/frameworks/nuxt/), [Astro](https://jana-kabrit.github.io/AgentFriendly/frameworks/astro/), [Django](https://jana-kabrit.github.io/AgentFriendly/frameworks/django/) and [Flask](https://jana-kabrit.github.io/AgentFriendly/frameworks/flask/).

### See what an agent receives

```bash
curl http://localhost:3000/docs -H "Accept: text/markdown"
npx @agent-friendly/cli validate http://localhost:3000
```

---

## Examples

### Rules for agents

```typescript
createAgentFriendlyMiddleware({
  access: {
    deny: ["/admin/**", "/checkout/**"],
    agentTypes: { "training-crawler": "deny-all" },
    rateLimit: { maxRequests: 60, windowSeconds: 60 },
  },
  privacy: { enabled: true },
});
```

### Tools

```typescript
import { AgentFriendlyMiddleware, createAgentFriendlyMiddleware } from "@agent-friendly/express";

const agentFriendly = new AgentFriendlyMiddleware();

agentFriendly.registerTool<{ query: string }>(
  {
    tool: "searchProducts",
    description: "Search the catalog by name. Returns names and prices in USD.",
    schema: {
      type: "object",
      properties: { query: { type: "string" } },
      required: ["query"],
    },
  },
  ({ query }) => database.products.search(query),
);

app.use(createAgentFriendlyMiddleware(agentFriendly));
```

The tool is listed in the discovery files and answers `POST /agent/tools/searchProducts`.

### Payments

```typescript
createAgentFriendlyMiddleware({
  monetization: {
    enabled: true,
    walletAddress: "0x209693Bc6afc0C5328bA36FaF03C514EF312287C",
    network: "base-sepolia",
    facilitator: { url: "https://x402.org/facilitator" },
    routes: { "GET /reports/**": { price: "$0.01" } },
  },
});
```

An agent pays only if the request succeeds, and gets the content only if the payment went through.

### Who is asking

```typescript
import { getAgentContext } from "@agent-friendly/express";

const context = getAgentContext();
if (context?.tier === "verified-agent") {
  console.log(`Signed by ${context.verifiedIdentity?.operatorDomain}`);
}
```

---

## How it works

```text
request ──► identify ──► discovery file? ──► person? ──► allowed? ──► paid for? ──► tool call?
                              │                 │            │            │            │
                              ▼                 │            ▼            ▼            ▼
                          llms.txt, …           │        403 / 429       402       run the tool
                                                │                                      │
                                                ▼                                      │
                                       your route handler ◄── agents that may pass     │
                                                │                                      │
                                                ▼                                      ▼
response ◄── settle the payment ◄── mask personal data ◄── convert to markdown ◄───────┘
```

People skip everything except the first step. The [documentation](https://jana-kabrit.github.io/AgentFriendly/guides/how-it-works/) explains each one, and [docs/architecture](./docs/architecture/README.md) explains the code.

---

## Packages

| Package                                                 | For                                                |
| ------------------------------------------------------- | -------------------------------------------------- |
| [`@agent-friendly/express`](./packages/express)         | Express 4 and 5                                    |
| [`@agent-friendly/next`](./packages/next)               | Next.js                                            |
| [`@agent-friendly/hono`](./packages/hono)               | Hono, on Cloudflare Workers and elsewhere          |
| [`@agent-friendly/nuxt`](./packages/nuxt)               | Nuxt 3 and 4                                       |
| [`@agent-friendly/astro`](./packages/astro)             | Astro with a server                                |
| [`@agent-friendly/core`](./packages/core)               | Any framework with Web-standard requests           |
| [`@agent-friendly/cli`](./packages/cli)                 | `init`, `validate`, `preview` and `test-detection` |
| [`@agent-friendly/ua-database`](./packages/ua-database) | The list of known agents, for both languages       |
| [`agentfriendly`](./python_sdk) (PyPI)                  | FastAPI, Starlette, Django and Flask               |

---

## Standards

| Standard                                                                                                                                              | Layer | State in December 2026                                                                |
| ----------------------------------------------------------------------------------------------------------------------------------------------------- | ----- | ------------------------------------------------------------------------------------- |
| [Web Bot Auth](https://datatracker.ietf.org/group/webbotauth/) on [RFC 9421](https://www.rfc-editor.org/rfc/rfc9421)                                  | 0     | Draft of an IETF working group. ChatGPT agent signs, Google-Agent experiments with it |
| `Accept: text/markdown` ([RFC 7763](https://www.rfc-editor.org/rfc/rfc7763))                                                                          | 2     | Sent by Claude Code, Cursor, OpenCode and Copilot                                     |
| [Content Signals](https://contentsignals.org)                                                                                                         | 2     | Published by Cloudflare, on about 4% of the largest sites                             |
| [x402](https://x402.org) version 2                                                                                                                    | 7     | Released, governed by the x402 Foundation at the Linux Foundation                     |
| [llms.txt](https://llmstxt.org)                                                                                                                       | 1     | Common on websites, rarely requested by crawlers                                      |
| [Agent Handshake Protocol](https://github.com/AHP-Organization/agent-handshake-protocol), [webagents.md](https://github.com/browser-use/webagents.md) | 1     | Drafts with few users                                                                 |

---

## Development

Requires Node.js 22, pnpm and Python 3.11 or later.

```bash
pnpm install
pnpm build
pnpm test
```

```bash
cd python_sdk
pip install -e ".[dev]"
pytest
```

```text
├── packages/        TypeScript packages
├── python_sdk/      Python package
├── conformance/     Inputs and expected results that both SDKs have to agree on
├── e2e/             Installs the packages into real applications of each framework
├── examples/        Express and Next.js
├── docs-site/       Documentation, published at jana-kabrit.github.io/AgentFriendly
└── docs/            Architecture, decision records and research
```

See [CONTRIBUTING.md](./CONTRIBUTING.md) for how to contribute, for example an agent that is missing from the database.

## License

MIT. See [LICENSE](./LICENSE).
