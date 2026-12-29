---
title: agentfriendly validate
description: Check how a running site treats agents and people.
---

```bash
npx @agent-friendly/cli validate https://shop.example
```

Without an address, it checks `http://localhost:3000`. It works for any site, also for those that do not use AgentFriendly.

It requests the discovery files, and one page as an agent and as a browser. The exit code is `1` if a required check fails, so you can use it in CI.

| Option        | Description         |
| ------------- | ------------------- |
| `--url <url>` | Same as the address |
