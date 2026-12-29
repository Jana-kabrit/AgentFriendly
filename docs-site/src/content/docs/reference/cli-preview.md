---
title: agentfriendly preview
description: See what an agent receives from a page.
---

```bash
npx @agent-friendly/cli preview https://shop.example/docs
npx @agent-friendly/cli preview https://shop.example/docs --ua "ClaudeBot/1.0"
```

Requests a page as an agent, and shows the status, the headers that matter to agents, and the beginning of the content.

| Option              | Default                  | Description           |
| ------------------- | ------------------------ | --------------------- |
| `--url <url>`       | `http://localhost:3000/` | Same as the address   |
| `--ua <string>`     | GPTBot                   | User-Agent to send    |
| `--accept <string>` | `*/*`                    | Accept header to send |
