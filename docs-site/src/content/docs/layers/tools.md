---
title: "Layer 6: Tools"
description: Functions of your application that agents can discover and call.
---

An agent that wants to do something on a website usually has to operate its forms. A tool is a better way: a function with a description and a schema for its input.

## Register a tool

Create the middleware yourself, register tools on it, and pass it to the adapter instead of a configuration:

```typescript
import { AgentFriendlyMiddleware, createAgentFriendlyMiddleware } from "@agent-friendly/express";

const agentFriendly = new AgentFriendlyMiddleware({ access: { deny: ["/admin/**"] } });

agentFriendly.registerTool<{ query: string; limit?: number }>(
  {
    tool: "searchProducts",
    description: "Search the catalog by name. Returns names and prices in USD.",
    schema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Part of the product name" },
        limit: { type: "integer", minimum: 1, maximum: 50 },
      },
      required: ["query"],
    },
  },
  async ({ query, limit = 10 }, context) => {
    console.log(`Search by ${context.matchedAgent?.agentName ?? "an unknown agent"}`);
    return database.products.search(query, limit);
  },
);

app.use(createAgentFriendlyMiddleware(agentFriendly));
```

In Python:

```python
from agentfriendly import AgentFriendlyConfig, AgentFriendlyMiddleware, ToolDefinition

agent_friendly = AgentFriendlyMiddleware(AgentFriendlyConfig())


def search_products(tool_input, context):
    return database.search(tool_input["query"], tool_input.get("limit", 10))


agent_friendly.register_tool(
    ToolDefinition(
        name="search_products",
        description="Search the catalog by name. Returns names and prices in USD.",
        schema={
            "type": "object",
            "properties": {"query": {"type": "string"}, "limit": {"type": "integer"}},
            "required": ["query"],
        },
    ),
    search_products,
)
```

The [framework guides](/frameworks/express) show where to pass the instance. The tool is now listed in the [discovery files](/layers/discovery) and can be called:

```bash
curl http://localhost:3000/agent/tools/searchProducts \
  -A "Claude-User/1.0" \
  -H "Content-Type: application/json" \
  -d '{"query": "keyboard"}'
```

## What happens to a call

| Check                                                           | Otherwise |
| --------------------------------------------------------------- | --------- |
| The [access rules](/layers/access-control) allow it             | `403`     |
| It is within the rate limit                                     | `429`     |
| It is [paid for](/layers/monetization), if the tool has a price | `402`     |
| The tool exists                                                 | `404`     |
| The caller has the tool's trust tier                            | `403`     |
| There is a delegation token, if the tool needs one              | `403`     |
| The input is a JSON object that fits the schema                 | `400`     |
| The handler succeeds                                            | `500`     |

The agent sees why its input was refused. It does not see the message of an error in your handler, which may contain internals; that goes to your log.

People cannot call tools: the lowest tier is `known-agent`.

## Requirements of a tool

```typescript
agentFriendly.registerTool(
  {
    tool: "cancelOrder",
    description: "Cancel an order that has not been shipped",
    minTier: "verified-agent",
    tenantScoped: true,
  },
  ({ orderNumber }, { tenantContext }) =>
    database.orders.cancel(orderNumber, tenantContext?.userId),
);
```

`tenantScoped` requires a [delegation token](/layers/multi-tenancy), so `tenantContext` says for which user the agent acts. See [ToolDefinition](/reference/tool-definition) for all fields.

## Change a tool

Agents may keep using a definition they have read earlier. For an incompatible change, register a new major version next to the old one:

- `POST /agent/tools/searchProducts` calls the highest version
- `POST /agent/tools/searchProducts?version=1` calls the highest 1.x.x
- `GET /.well-known/agent-tools/v1.json` describes the tools of major version 1

## Long-running tasks

In the TypeScript SDK, an operation that takes longer than a request can be a task. The agent gets an address to ask for the result:

```typescript
agentFriendly.registerTask({
  name: "exportOrders",
  description: "Export all orders of a year as CSV",
  handler: async ({ year }) => ({ downloadUrl: await database.orders.exportYear(year) }),
});
```

- `POST /agent/tasks/exportOrders` answers `202` with a `taskId` and a `pollUrl`
- `GET /agent/tasks/{taskId}` answers with the status `running`, `completed` or `failed`, and the result

Only the caller that started a task can see it. Tasks are kept in the memory of the process: they do not survive a restart, and polling has to reach the same instance.

## Options

| Option                   | Default    | Description                                  |
| ------------------------ | ---------- | -------------------------------------------- |
| `enabled`                | `true`     | Whether to serve the endpoints               |
| `basePath`               | `"/agent"` | Path below which they live                   |
| `taskTimeoutMs`          | `300000`   | Longest time a task may run. TypeScript only |
| `resultRetentionSeconds` | `86400`    | How long a result is kept. TypeScript only   |
