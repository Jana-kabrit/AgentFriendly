---
title: FastAPI
description: Use AgentFriendly in a FastAPI or Starlette application.
---

```bash
pip install "agentfriendly[fastapi]"
```

```python
from fastapi import FastAPI
from fastapi.responses import HTMLResponse
from agentfriendly import AccessConfig, AgentFriendlyConfig, get_agent_context
from agentfriendly.adapters.fastapi import AgentFriendlyMiddleware

app = FastAPI()
app.add_middleware(
    AgentFriendlyMiddleware,
    config=AgentFriendlyConfig(access=AccessConfig(deny=["/admin/**"])),
)


@app.get("/docs-page", response_class=HTMLResponse)
async def docs_page():
    context = get_agent_context()
    reader = "agent" if context and context.is_agent else "person"
    return f"<html><body><h1>Docs</h1><p>Hello, {reader}.</p></body></html>"
```

The context is also available as `request.state.agent_context`.

The middleware is plain ASGI and wraps any ASGI application, not only FastAPI. Streams and server-sent events pass through as they come.

## Tools

```python
import agentfriendly
from fastapi import FastAPI
from agentfriendly.adapters.fastapi import AgentFriendlyMiddleware

agent_friendly = agentfriendly.AgentFriendlyMiddleware()


async def ping(tool_input, context):
    return "ok"


agent_friendly.register_tool(
    agentfriendly.ToolDefinition("ping", "Check that the site is up"), ping
)

app = FastAPI()
app.add_middleware(AgentFriendlyMiddleware, config=agent_friendly)
```

`async` handlers run in the event loop of your application, and regular functions in a worker thread. See [tools](/layers/tools).

## Good to know

- **Compression.** Middleware that is added later runs earlier. Add `GZipMiddleware` after this one.
- **Behind a proxy**, start Uvicorn with `--proxy-headers` and `--forwarded-allow-ips`, so that it reports the address of the client.
