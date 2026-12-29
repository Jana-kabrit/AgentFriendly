"""
Decides whether a request should receive markdown, and builds the response headers that
describe the content.
"""

from __future__ import annotations

from collections.abc import Iterable
from typing import Literal

from ..access.path_patterns import matches_any_pattern
from ..config import ContentConfig, ContentSignalsConfig
from ..types import AgentContext, TrustTier, meets_minimum_tier

_ALWAYS_EXCLUDED_PATTERNS = ("**/*.json", "**/api/**")
"""Paths that serve data rather than pages."""

_PROACTIVE_MINIMUM_TIER: dict[str, TrustTier] = {
    "suspected": "suspected-agent",
    "known": "known-agent",
    "verified": "verified-agent",
}
"""Lowest tier that gets markdown without asking, per ``detection.proactive_markdown``."""


def build_content_signal_header(signals: ContentSignalsConfig) -> str:
    """Build the header value, such as "ai-train=no, ai-input=yes, search=yes"."""
    uses = {"ai-train": signals.ai_train, "ai-input": signals.ai_input, "search": signals.search}
    return ", ".join(f"{use}={'yes' if is_allowed else 'no'}" for use, is_allowed in uses.items())


def should_serve_markdown(
    context: AgentContext,
    proactive_markdown: Literal["known", "suspected", "verified", False],
) -> bool:
    """
    Whether to serve markdown to this request (ADR-008): always when an agent asks for it,
    otherwise from the tier set by ``detection.proactive_markdown``.
    """
    if not context.is_agent:
        return False
    if context.requested_markdown:
        return True
    if proactive_markdown is False:
        return False
    return meets_minimum_tier(context.tier, _PROACTIVE_MINIMUM_TIER[proactive_markdown])


def is_excluded_from_markdown(path: str, user_excluded: Iterable[str]) -> bool:
    """Whether a path is never converted, by built-in rule or by configuration."""
    return matches_any_pattern(path, [*_ALWAYS_EXCLUDED_PATTERNS, *user_excluded])


def build_agent_response_headers(
    context: AgentContext, config: ContentConfig, is_debug_mode: bool
) -> dict[str, str]:
    """Headers added to every response for an agent, plus debug headers in debug mode."""
    headers = {"content-signal": build_content_signal_header(config.signals)}
    if not is_debug_mode:
        return headers

    headers |= {
        "x-agentfriendly-tier": context.tier,
        "x-agentfriendly-request-id": context.request_id,
        "x-agentfriendly-signals": ",".join(context.signals),
        "x-agentfriendly-detection-reason": context.tier_reason,
    }
    if context.matched_agent:
        headers["x-agentfriendly-agent-name"] = context.matched_agent.agent_name
        headers["x-agentfriendly-agent-operator"] = context.matched_agent.operator
    return headers
