---
"@agent-friendly/core": minor
---

Analytics events are actually recorded.

The SDK described events and storage backends, but nothing created an event, and no backend other than the webhook existed. Now every response, tool call, refusal and visit from an AI product is recorded, if you set one of these:

- `analytics.webhookUrl` receives each batch of events as a JSON POST request
- `analytics.adapter` is your own storage: an object with `writeBatch(events)`

Without either, nothing is collected. No timer runs until there is an event, so the SDK works on Cloudflare Workers. New methods `flush()`, to pass to `waitUntil`, and `close()`, to call on shutdown.

**Migration:** replace `analytics.storage: "webhook"` and `connectionString` with `analytics.webhookUrl`. Remove `analytics.enabled` and the other values of `storage`, which never did anything.
