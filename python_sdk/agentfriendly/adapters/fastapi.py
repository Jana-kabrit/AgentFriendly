"""
FastAPI and Starlette adapter::

    from fastapi import FastAPI
    from agentfriendly import AgentFriendlyConfig, get_agent_context
    from agentfriendly.adapters.fastapi import AgentFriendlyMiddleware

    app = FastAPI()
    app.add_middleware(AgentFriendlyMiddleware, config=AgentFriendlyConfig())

    @app.get("/docs")
    async def docs():
        context = get_agent_context()  # or request.state.agent_context

Middleware that is added later runs earlier, so add compression (``GZipMiddleware``) after
this one.
"""

from .asgi import AgentFriendlyMiddleware

__all__ = ["AgentFriendlyMiddleware"]
