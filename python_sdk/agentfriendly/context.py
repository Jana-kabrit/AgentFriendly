"""Access to the AgentContext of the request that is being handled."""

from __future__ import annotations

from contextvars import ContextVar

from .types import AgentContext

agent_context_variable: ContextVar[AgentContext | None] = ContextVar(
    "agentfriendly_context", default=None
)
"""Set by the adapters."""


def get_agent_context() -> AgentContext | None:
    """
    Get the AgentContext of the request that is being handled, or None outside of one.

    Example::

        @app.get("/docs")
        async def docs():
            context = get_agent_context()
            return {"is_agent": context is not None and context.is_agent}
    """
    return agent_context_variable.get()
