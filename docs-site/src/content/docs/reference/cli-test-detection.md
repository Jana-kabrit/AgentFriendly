---
title: agentfriendly test-detection
description: See how a request would be classified, without a server.
---

```bash
npx @agent-friendly/cli test-detection --ua "GPTBot/1.3"
npx @agent-friendly/cli test-detection --ua "curl/8.9" --accept "text/markdown"
```

Shows the [trust tier](/reference/trust-tier), the reason, the signals, and the entry in the database. It uses the default configuration, and simulates only the two headers you pass.

| Option              | Default                        | Description               |
| ------------------- | ------------------------------ | ------------------------- |
| `--ua <string>`     | The User-Agent of a browser    | User-Agent to simulate    |
| `--accept <string>` | The Accept header of a browser | Accept header to simulate |

To see how your running application classifies a real request, with your configuration, enable [`debug`](/reference/config#debug) and open `/agent-debug`.
