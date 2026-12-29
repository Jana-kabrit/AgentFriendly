---
title: Installation
description: Packages, supported versions and what they depend on.
---

## Packages

| Package                       | For                       | Tested with         |
| ----------------------------- | ------------------------- | ------------------- |
| `@agent-friendly/next`        | Next.js                   | 15 and 16           |
| `@agent-friendly/express`     | Express                   | 4 and 5             |
| `@agent-friendly/hono`        | Hono, Cloudflare Workers  | 4 and 5             |
| `@agent-friendly/nuxt`        | Nuxt                      | 3 and 4             |
| `@agent-friendly/astro`       | Astro with a server       | 4 and 7             |
| `@agent-friendly/core`        | Any other framework       | Node.js 20 or later |
| `@agent-friendly/cli`         | Setup and checks          | Node.js 20 or later |
| `@agent-friendly/ua-database` | The list of known agents  |                     |
| `agentfriendly` (PyPI)        | FastAPI, Django and Flask | Python 3.11 to 3.13 |

"Tested" means that the packed package is installed into a real application of that version, built, started and queried on every change.

## TypeScript

Install the package for your framework. It brings the core along, and re-exports what you usually need from it.

```bash
npm install @agent-friendly/express
```

The converter from HTML to markdown is plain JavaScript and part of the core. It runs in Node.js, the Edge Runtime and Cloudflare Workers, and needs no additional packages.

## Python

The extras install the framework. Leave them out if you have it already.

```bash
pip install agentfriendly
pip install "agentfriendly[fastapi]"
pip install "agentfriendly[django]"
pip install "agentfriendly[flask]"
```

## Without a framework adapter

If your framework uses Web-standard `Request` and `Response` objects, the core is enough:

```typescript
import { AgentFriendlyMiddleware, fromWebRequest } from "@agent-friendly/core";

const agentFriendly = new AgentFriendlyMiddleware({ access: { deny: ["/admin/**"] } });

export function handleRequest(request: Request, clientAddress: string): Promise<Response> {
  return agentFriendly.handle(fromWebRequest(request, { ip: clientAddress }), () =>
    renderPage(request),
  );
}
```

In Python, `agentfriendly.adapters.asgi` wraps any ASGI application.
