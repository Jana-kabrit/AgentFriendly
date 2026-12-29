---
title: ToolDefinition
description: All fields of a tool.
---

```typescript
import type { ToolDefinition } from "@agent-friendly/core";

const definition: ToolDefinition = {
  tool: "searchOrders",
  description: "Search the orders of the user. Returns their numbers, dates and totals.",
  version: "1.2.0",
  schema: {
    type: "object",
    properties: { query: { type: "string", description: "Product name or order number" } },
    required: ["query"],
  },
  minTier: "known-agent",
  tenantScoped: true,
  piiFields: ["shippingAddress"],
  pricing: { model: "per-request", amount: 0.01 },
  tags: ["orders"],
};
```

| Field          | Python          | Default         | Description                                                                                        |
| -------------- | --------------- | --------------- | -------------------------------------------------------------------------------------------------- |
| `tool`         | `name`          |                 | Required. Part of the address. Letters, digits, `_` and `-`                                        |
| `description`  | `description`   |                 | Required. Written for a language model: say what goes in and what comes out                        |
| `version`      | `version`       | `"1.0.0"`       | Version of the input. See [change a tool](/layers/tools#change-a-tool)                             |
| `schema`       | `schema`        | Any JSON object | JSON Schema (draft 7) of the input                                                                 |
| `minTier`      | `min_tier`      | `"known-agent"` | Lowest [tier](/reference/trust-tier) that may call it, or `"verified-agent"`                       |
| `tenantScoped` | `tenant_scoped` | `false`         | Whether it needs a [delegation token](/layers/multi-tenancy)                                       |
| `piiFields`    | `pii_fields`    | `[]`            | Fields of the result that are always [masked](/layers/privacy#mask-fields-of-a-tool-result)        |
| `pricing`      | `price`         | Free            | Price per call in USDC. Needs [`monetization.enabled`](/layers/monetization). In Python: `"$0.01"` |
| `tags`         | `tags`          | `[]`            | For your own use, shown in the discovery files                                                     |

## The handler

The function receives the validated input and the [AgentContext](/reference/agent-context). What it returns is sent as JSON.

```typescript
agentFriendly.registerTool<{ query: string }>(definition, async ({ query }, context) => {
  const userId = context.tenantContext?.userId;
  return database.orders.search(userId, query);
});
```

An error in the handler becomes `500` with a general message, and is logged. To tell the agent what went wrong, return it: `return { error: "This order has been shipped already" }`.
