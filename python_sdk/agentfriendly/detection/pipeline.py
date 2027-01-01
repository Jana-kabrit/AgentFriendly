"""
Layer 0 — Detection pipeline.

Collects detection signals and resolves the highest trust tier that any of them earns:

1. User-Agent in the agent database → "known-agent"
2. asks for markdown, or headers no browser sends → "suspected-agent"
3. none of the above → "human"

Traditional crawlers (search engines, link previews) are resolved as "human" on purpose: they
must receive exactly what a browser receives.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime

from ..config import DetectionConfig
from ..request import AgentRequest, normalize_path
from ..types import AgentContext, AgentEntry, DetectionSignal, TrustTier
from .signal_accept_header import analyze_accept_header
from .signal_header_heuristics import run_header_heuristics
from .signal_ua_database import match_user_agent


async def run_detection_pipeline(request: AgentRequest, config: DetectionConfig) -> AgentContext:
    """Classify a request."""
    headers = request.headers
    received_at = datetime.now(UTC).isoformat()
    user_agent = headers.get("user-agent", "")

    accept = analyze_accept_header(headers.get("accept"))
    asks_for_agent_format = accept.prefers_markdown or (
        accept.prefers_agent_json and config.agent_json_accept_header
    )
    matched_agent = match_user_agent(user_agent, config.custom_agents)
    looks_automated = config.header_heuristics and run_header_heuristics(headers).is_suspected

    signals: dict[DetectionSignal, bool] = {
        "accept-header": asks_for_agent_format,
        "ua-database": matched_agent is not None,
        "header-heuristics": looks_automated,
    }
    tier, reason = _resolve_tier(matched_agent, asks_for_agent_format, looks_automated)

    return AgentContext(
        request_id=str(uuid.uuid4()),
        received_at=received_at,
        tier=tier,
        tier_reason=reason,
        signals=tuple(name for name, has_fired in signals.items() if has_fired),
        user_agent=user_agent,
        matched_agent=matched_agent,
        verified_identity=None,
        tenant_context=None,
        requested_markdown=accept.prefers_markdown,
        path=normalize_path(request.path),
        method=request.method,
        headers=headers,
        ip=request.ip,
    )


def _resolve_tier(
    matched_agent: AgentEntry | None,
    asks_for_agent_format: bool,
    looks_automated: bool,
) -> tuple[TrustTier, str]:
    if matched_agent and matched_agent.category == "traditional-crawler":
        return "human", (
            f"{matched_agent.agent_name} is a search or link-preview crawler and is served "
            "like a browser"
        )
    if matched_agent:
        return "known-agent", f"User-Agent matches {matched_agent.agent_name}"
    if asks_for_agent_format:
        return "suspected-agent", "Accept header asks for an agent format"
    if looks_automated:
        return "suspected-agent", "Headers do not look like a browser"
    return "human", "No agent signals"
