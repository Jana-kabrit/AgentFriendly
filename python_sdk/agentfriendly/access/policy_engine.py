"""
Decides whether an agent request is allowed, in this order:

1. policy for the operator (by verified domain or database name)
2. policy for the agent category
3. policy for suspected agents
4. route rules: denied if the path matches ``deny`` and does not match ``allow``

The first policy that denies wins. Requests of people are never blocked here.
"""

from __future__ import annotations

from collections.abc import Iterator

from ..config import AccessConfig, AgentTypePolicy
from ..types import AgentContext
from .path_patterns import matches_any_pattern


def find_denial(context: AgentContext, config: AccessConfig) -> str | None:
    """The reason why a request is denied, or None if it is allowed."""
    if not context.is_agent:
        return None

    is_explicitly_allowed = matches_any_pattern(context.path, config.allow)
    for subject, policy in _applicable_policies(context, config):
        if policy == "deny-all":
            return f"{subject} is not allowed on this site"
        if policy == "allow-public" and config.allow and not is_explicitly_allowed:
            return f"{subject} may only access public routes"

    if matches_any_pattern(context.path, config.deny) and not is_explicitly_allowed:
        return f'Path "{context.path}" is not available to agents'
    return None


def _applicable_policies(
    context: AgentContext, config: AccessConfig
) -> Iterator[tuple[str, AgentTypePolicy]]:
    """The configured policies that apply to this agent, most specific first."""
    operator_names = [
        context.verified_identity.operator_domain if context.verified_identity else None,
        context.matched_agent.operator if context.matched_agent else None,
    ]
    for name in operator_names:
        if name in config.operators:
            yield name, config.operators[name]

    agent_types = [
        context.agent_category if context.agent_category != "traditional-crawler" else None,
        context.tier if context.tier == "suspected-agent" else None,
    ]
    for agent_type in agent_types:
        if agent_type in config.agent_types:
            yield agent_type, config.agent_types[agent_type]
