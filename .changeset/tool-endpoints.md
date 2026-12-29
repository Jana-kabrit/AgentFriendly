---
"@agent-friendly/core": minor
---

Agents can call the tools that the discovery files list.

Registered tools were advertised, but nothing answered a call. The SDK now serves:

- `POST /agent/tools/{name}` calls a tool. `?version=1` selects a version
- `POST /agent/tasks/{name}` starts a long-running task, and `GET /agent/tasks/{id}` returns its status and result
- `POST /agent/converse` asks the site a question, if `discovery.converseEndpoint` is set

Every call is checked before your handler runs: trust tier, delegation token for tools with `tenantScoped`, and the input against the JSON Schema. `piiFields` are masked in the result. Errors of a handler are logged on the server and not shown to the agent.

- New method `registerTask` for tasks. Results are only visible to the caller that started the task, and the number of running and stored tasks is limited
- The handler receives the input typed as you declare it: `registerTool<{ query: string }>(...)`

**Migration:** remove `tools.retainResults`, which never did anything, and `pricing.currency`, since prices are always in USDC. The pricing model `per-token` is gone, because x402 cannot charge an amount that is only known afterwards. `middleware.taskQueue` is replaced by `registerTask`.
