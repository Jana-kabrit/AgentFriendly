---
title: agentfriendly init
description: Set up the middleware in an existing project.
---

```bash
npx @agent-friendly/cli init
```

Finds out which framework your project uses, asks a few questions, writes the file with the middleware, and tells you which package to install and what is left to do.

| Framework | File it writes                                                                    |
| --------- | --------------------------------------------------------------------------------- |
| Next.js   | `proxy.ts` or `middleware.ts`, depending on the version, next to the `app` folder |
| Nuxt      | `server/middleware/agent-friendly.ts`                                             |
| Astro     | `src/middleware.ts`                                                               |
| Express   | `agent-friendly.ts`, in `src` if there is one                                     |
| Hono      | `agent-friendly.ts`, in `src` if there is one                                     |

An existing file is not touched, unless you say `--force`.

| Option               | Description                                                    |
| -------------------- | -------------------------------------------------------------- |
| `--framework <name>` | `next`, `nuxt`, `astro`, `hono` or `express`                   |
| `--yes`, `-y`        | Use the detected framework and the defaults, without questions |
| `--force`            | Overwrite an existing file                                     |
