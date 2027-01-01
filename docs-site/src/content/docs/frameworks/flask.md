---
title: Flask
description: Use AgentFriendly in a Flask application.
---

```bash
pip install "agentfriendly[flask]"
```

```python
from flask import Flask
from agentfriendly import AccessConfig, AgentFriendlyConfig, get_agent_context
from agentfriendly.adapters.flask import init_app

app = Flask(__name__)
init_app(app, AgentFriendlyConfig(access=AccessConfig(deny=["/admin/**"])))


@app.get("/docs-page")
def docs_page():
    context = get_agent_context()  # Or flask.g.agent_context
    reader = "agent" if context and context.is_agent else "person"
    return f"<html><body><h1>Docs</h1><p>Hello, {reader}.</p></body></html>"
```

## Tools

```python
from flask import Flask
from agentfriendly import AgentFriendlyMiddleware, ToolDefinition
from agentfriendly.adapters.flask import init_app

agent_friendly = AgentFriendlyMiddleware()
agent_friendly.register_tool(
    ToolDefinition("ping", "Check that the site is up"), lambda tool_input, context: "ok"
)

app = Flask(__name__)
init_app(app, agent_friendly)
```

Handlers run in the thread of the request, where Flask's own `request` and `g` are available. See [tools](/layers/tools).

## Good to know

- **Compression.** Flask runs response hooks in reverse order. Initialize Flask-Compress before this extension.
- **Behind a proxy**, use Werkzeug's `ProxyFix`, so that Flask knows the address, protocol and host of the client.
- The extension runs an event loop for each request, which takes about a millisecond.
