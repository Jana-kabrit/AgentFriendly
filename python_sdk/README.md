# agentfriendly

Middleware that makes a Python web application work well for AI agents, and keeps you in control of what they may do. For FastAPI, Starlette, Django and Flask, on Python 3.11 or later.

| Layer            | What it does                                                                                  |
| ---------------- | --------------------------------------------------------------------------------------------- |
| 0. Detection     | Classifies each request as a person, a suspected, a known or a verified agent                 |
| 1. Discovery     | Serves `llms.txt`, `agent.json`, `webagents.md` and `agent-tools.json`                        |
| 2. Content       | Converts your HTML pages to markdown for agents                                               |
| 3. Analytics     | Reports what agents do, to a webhook or your own backend                                      |
| 4. Access        | Route rules, policies per agent or operator, and rate limits                                  |
| 5. Privacy       | Masks personal data in responses to agents                                                    |
| 6. Tools         | Turns functions into endpoints that agents can call, with input validation                    |
| 7. Monetization  | Charges per request with [x402](https://x402.org) version 2, through a facilitator you choose |
| 8. Multi-tenancy | Lets a user authorize an agent to act for them, with a token that expires and can be revoked  |

People get exactly the pages they got before.

## Quick start

### FastAPI and Starlette

```bash
pip install "agentfriendly[fastapi]"
```

```python
from fastapi import FastAPI
from agentfriendly import AccessConfig, AgentFriendlyConfig
from agentfriendly.adapters.fastapi import AgentFriendlyMiddleware

app = FastAPI()
app.add_middleware(
    AgentFriendlyMiddleware,
    config=AgentFriendlyConfig(access=AccessConfig(deny=["/admin/**"])),
)
```

The middleware is plain ASGI, so it also wraps applications of other ASGI frameworks.

### Django

```bash
pip install "agentfriendly[django]"
```

```python
# settings.py
MIDDLEWARE = [
    "django.middleware.gzip.GZipMiddleware",  # Compression goes first, if you use it.
    "agentfriendly.adapters.django.AgentFriendlyMiddleware",
    # ... everything else
]

AGENTFRIENDLY = {
    "access": {"deny": ["/admin/**"]},
}
```

### Flask

```bash
pip install "agentfriendly[flask]"
```

```python
from flask import Flask
from agentfriendly import AccessConfig, AgentFriendlyConfig
from agentfriendly.adapters.flask import init_app

app = Flask(__name__)
init_app(app, AgentFriendlyConfig(access=AccessConfig(deny=["/admin/**"])))
```

## Try it

```bash
curl -H "Accept: text/markdown" http://localhost:8000/
```

With `debug=True`, `/agent-debug` shows how a request was classified and why. Never enable this in production.

## Who is asking

```python
from agentfriendly import get_agent_context


@app.get("/")
async def home():
    context = get_agent_context()
    if context and context.is_agent:
        print(context.tier, context.tier_reason)
```

The tier says who is asking, not what they may do. A User-Agent is only a claim. A `verified-agent` has proven its identity with a signature ([Web Bot Auth](https://datatracker.ietf.org/group/webbotauth/)) from an operator you trust; ChatGPT agent and Google-Agent are trusted by default, and `detection.trusted_signature_agents` changes the list. Set `discovery.site_url` to the public address of your site, because a signature only counts if it was made for it.

## Tools

Create the middleware yourself to register tools on it. Handlers can be regular or `async` functions.

```python
from agentfriendly import AgentFriendlyConfig, AgentFriendlyMiddleware, ToolDefinition

agent_friendly = AgentFriendlyMiddleware(AgentFriendlyConfig())


def search_products(tool_input, context):
    return {"products": find_products(tool_input["query"])}


agent_friendly.register_tool(
    ToolDefinition(
        name="search_products",
        description="Search the catalog. Returns up to 20 products with their prices.",
        schema={
            "type": "object",
            "properties": {"query": {"type": "string"}},
            "required": ["query"],
        },
    ),
    search_products,
)
```

Then pass `agent_friendly` where the examples above pass a configuration. In Django, set `AGENTFRIENDLY = "myproject.agents.agent_friendly"`, the dotted path of the variable.

The tool is now listed in the discovery files and answers `POST /agent/tools/search_products`.

## Payments

```python
from agentfriendly import FacilitatorConfig, MonetizationConfig, X402RouteConfig

MonetizationConfig(
    enabled=True,
    wallet_address="0x...",
    network="base-sepolia",
    facilitator=FacilitatorConfig("https://x402.org/facilitator"),  # Test networks only.
    routes={"GET /reports/**": X402RouteConfig("$0.01")},
)
```

An agent is charged only after your application has answered successfully, and gets the content only if the payment went through.

## Good to know

- **Caches.** Markdown is sent with `Cache-Control: private`, and HTML with `Vary: Accept`. A CDN that ignores `Vary` still serves cached HTML to agents, because the request never reaches your application.
- **Limits per process.** Rate limits and revoked sessions are kept in memory. With several workers, each counts for itself.
- **Client addresses.** The adapters use the address your server reports. Behind a proxy, configure the server for it (`--proxy-headers` in Uvicorn, `ProxyFix` in Flask), or all clients share one rate limit.
- **Compared with the TypeScript SDK**, this package has no long-running tasks, no `converse` endpoint and no Clawdentity support. Everything else behaves the same: both SDKs run against the same [conformance fixtures](https://github.com/Jana-kabrit/AgentFriendly/tree/main/conformance).

## License

MIT
