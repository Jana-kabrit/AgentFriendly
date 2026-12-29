---
title: "Layer 3: Analytics"
description: Events about what agents do on your site, sent to a webhook or your own backend.
---

Client-side analytics do not see agents, because agents do not run your JavaScript. The middleware sees every request, and reports it to a place of your choice. Nothing is collected until you configure one.

## Send events to a webhook

```typescript
createAgentFriendlyMiddleware({
  analytics: {
    webhookUrl: "https://collector.example/events",
    webhookHeaders: { Authorization: `Bearer ${process.env["COLLECTOR_TOKEN"]}` },
  },
});
```

The webhook receives `POST` requests with `{"events": [...]}`.

## Store events yourself

```typescript
import type { AnalyticsAdapter } from "@agent-friendly/core";

const databaseAdapter: AnalyticsAdapter = {
  async writeBatch(events) {
    await database.agentEvents.insertMany(events);
  },
};

createAgentFriendlyMiddleware({ analytics: { adapter: databaseAdapter } });
```

In Python, `write_batch` is a regular method that runs in a background thread:

```python
from agentfriendly import AgentFriendlyConfig, AnalyticsConfig


class DatabaseAdapter:
    def write_batch(self, events):
        database.insert_many("agent_events", events)


config = AgentFriendlyConfig(analytics=AnalyticsConfig(adapter=DatabaseAdapter()))
```

## Events

| Type                 | When                                        | Additional fields       |
| -------------------- | ------------------------------------------- | ----------------------- |
| `page-view`          | Your application answered a request         | `markdownTokens`        |
| `llm-referral`       | A person followed a link from an AI product | `referrerPlatform`      |
| `tool-call`          | An agent called a tool                      |                         |
| `access-denied`      | A rule refused an agent                     | `reason`                |
| `rate-limited`       | An agent sent too many requests             |                         |
| `payment-challenged` | An agent was asked to pay                   | `amountUsdc`            |
| `payment-completed`  | A payment was settled                       | `amountUsdc`, `network` |

Page views are recorded for people as well, so that you can compare. The field `tier` tells them apart. Every event has the same basic fields, in both SDKs:

```json
{
  "type": "page-view",
  "eventId": "0f5a1c1e-6d1b-4a55-9a43-0d1d1d3a8a11",
  "timestamp": "2026-12-29T12:00:00.000Z",
  "requestId": "6ba7b810-9dad-41d1-80b4-00c04fd430c8",
  "tier": "known-agent",
  "path": "/docs/intro",
  "method": "GET",
  "statusCode": 200,
  "responseTimeMs": 41,
  "userAgent": "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.3; +https://openai.com/gptbot)",
  "agentName": "GPTBot",
  "agentOperator": "OpenAI",
  "agentCategory": "training-crawler",
  "signals": ["ua-database", "header-heuristics"],
  "verifiedAgentId": null,
  "tenantId": null,
  "sessionId": null,
  "markdownTokens": 512
}
```

Events contain neither IP addresses nor query strings.

## How events are written

Events are buffered and written in batches, so that no request waits for the backend. A batch that cannot be written is dropped and logged: losing analytics is acceptable, breaking your site is not. The Next.js and Hono adapters write the buffer before a serverless platform stops the process. Elsewhere, call `flush()` when your process shuts down; the Python SDK does so by itself.

## Options

| Option              | Default | Description                                                                   |
| ------------------- | ------- | ----------------------------------------------------------------------------- |
| `webhookUrl`        |         | Address that receives the events                                              |
| `webhookHeaders`    | `{}`    | Headers for the webhook, such as a token                                      |
| `adapter`           |         | Your own backend. Used instead of the webhook                                 |
| `trackLlmReferrals` | `true`  | Whether to record visitors from ChatGPT, Claude, Perplexity and others        |
| `batchSize`         | `50`    | Number of events that triggers a write                                        |
| `flushIntervalMs`   | `5000`  | Longest time an event waits. In Python: `flush_interval_seconds`, default `5` |
