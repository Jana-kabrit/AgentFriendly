"""
Layer 0 — Detection pipeline.

Collects detection signals and resolves the highest trust tier that any of them earns:

1. valid signature → "verified-agent"
2. User-Agent in the agent database → "known-agent"
3. asks for markdown, or headers no browser sends → "suspected-agent"
4. none of the above → "human"

Traditional crawlers (search engines, link previews) are resolved as "human" on purpose: they
must receive exactly what a browser receives.
"""

from __future__ import annotations

import dataclasses
import uuid
from datetime import UTC, datetime
from urllib.parse import urlsplit

from ..config import DetectionConfig
from ..request import AgentRequest, normalize_path
from ..types import AgentContext, AgentEntry, DetectionSignal, TrustTier, VerifiedIdentity
from .signal_accept_header import analyze_accept_header
from .signal_header_heuristics import run_header_heuristics
from .signal_ua_database import match_user_agent
from .verifier_web_bot_auth import SignatureVerificationResult, verify_web_bot_auth


async def run_detection_pipeline(
    request: AgentRequest, config: DetectionConfig, site_url: str | None = None
) -> AgentContext:
    """
    Classify a request.

    :param site_url: Public origin of the site, which signatures have to be made for
    """
    headers = request.headers
    received_at = datetime.now(UTC).isoformat()
    user_agent = headers.get("user-agent", "")

    accept = analyze_accept_header(headers.get("accept"))
    asks_for_agent_format = accept.prefers_markdown or (
        accept.prefers_agent_json and config.agent_json_accept_header
    )
    matched_agent = match_user_agent(user_agent, config.custom_agents)
    looks_automated = config.header_heuristics and run_header_heuristics(headers).is_suspected
    verification = SignatureVerificationResult(None, None)
    if "signature-input" in headers:
        verification = await _verify_signature(request, config, site_url)

    signals: dict[DetectionSignal, bool] = {
        "accept-header": asks_for_agent_format,
        "ua-database": matched_agent is not None,
        "header-heuristics": looks_automated,
        "rfc9421-signature": verification.identity is not None,
    }
    tier, reason = _resolve_tier(
        verification.identity, matched_agent, asks_for_agent_format, looks_automated
    )
    if verification.error_reason:
        reason = f"{reason}. Identity not verified: {verification.error_reason}"

    return AgentContext(
        request_id=str(uuid.uuid4()),
        received_at=received_at,
        tier=tier,
        tier_reason=reason,
        signals=tuple(name for name, has_fired in signals.items() if has_fired),
        user_agent=user_agent,
        matched_agent=matched_agent,
        verified_identity=verification.identity,
        tenant_context=None,
        requested_markdown=accept.prefers_markdown,
        path=normalize_path(request.path),
        method=request.method,
        headers=headers,
        ip=request.ip,
    )


async def _verify_signature(
    request: AgentRequest, config: DetectionConfig, site_url: str | None
) -> SignatureVerificationResult:
    if site_url is None:
        reason = "discovery.site_url is not set, so the signature could be for another site"
        return SignatureVerificationResult(None, reason)
    # The client chooses the host in `request.url`. Another site that an agent has visited
    # could repeat the signed request here and name itself as the host.
    site = urlsplit(site_url)
    url = urlsplit(request.url)._replace(scheme=site.scheme, netloc=site.netloc).geturl()
    return await verify_web_bot_auth(
        dataclasses.replace(request, url=url), config.trusted_signature_agents
    )


def _resolve_tier(
    identity: VerifiedIdentity | None,
    matched_agent: AgentEntry | None,
    asks_for_agent_format: bool,
    looks_automated: bool,
) -> tuple[TrustTier, str]:
    if identity:
        return "verified-agent", f"Identity verified as {identity.agent_id}"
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
