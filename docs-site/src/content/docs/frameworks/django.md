---
title: Django
description: Use AgentFriendly in a Django project.
---

```bash
pip install "agentfriendly[django]"
```

```python title="settings.py"
MIDDLEWARE = [
    "django.middleware.gzip.GZipMiddleware",  # If you use it
    "agentfriendly.adapters.django.AgentFriendlyMiddleware",
    # ... everything else
]

AGENTFRIENDLY = {
    "access": {
        "deny": ["/admin/**"],
        "agent_types": {"training-crawler": "deny-all"},
    },
    "privacy": {"enabled": True},
}
```

It goes after compression and before everything else, so that it sees each request first and each finished page last. The names of the [options](/reference/config) are in `snake_case`. A name that does not exist is an error when Django starts.

## Who is asking

```python
from django.http import HttpResponse
from agentfriendly import get_agent_context


def docs_page(request):
    context = get_agent_context()  # Or request.agent_context
    reader = "agent" if context and context.is_agent else "person"
    return HttpResponse(f"<html><body><h1>Docs</h1><p>Hello, {reader}.</p></body></html>")
```

## Tools

Create the middleware in a module, and name it in the settings:

```python title="myproject/agents.py"
from agentfriendly import (
    AccessConfig,
    AgentFriendlyConfig,
    AgentFriendlyMiddleware,
    ToolDefinition,
)

agent_friendly = AgentFriendlyMiddleware(
    AgentFriendlyConfig(access=AccessConfig(deny=["/admin/**"]))
)


def count_orders(tool_input, context):
    from shop.models import Order

    return Order.objects.count()


agent_friendly.register_tool(ToolDefinition("count_orders", "Count all orders"), count_orders)
```

```python title="settings.py"
AGENTFRIENDLY = "myproject.agents.agent_friendly"
```

Regular functions run in the thread of the request, so the ORM works as usual. Import models inside the function, because the module is loaded before Django is ready. See [tools](/layers/tools).

## Good to know

- Works under WSGI and ASGI.
- Agents that call a tool send no CSRF token. This is not a hole: tools do not look at session cookies.
- The middleware runs an event loop for each request, which takes about a millisecond.
