"""Types shared by all layers. They mirror the types of the TypeScript SDK."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import Any, Literal

# ---------------------------------------------------------------------------
# Trust Tier
# ---------------------------------------------------------------------------

TrustTier = Literal["human", "suspected-agent", "known-agent", "verified-agent"]
"""
The classification of a request, in ascending order:

- ``human``: a browser, or a search or link-preview crawler that must be served like one
- ``suspected-agent``: asks for markdown, or has headers that no browser sends
- ``known-agent``: its User-Agent is in the database, or it has a valid delegation token
- ``verified-agent``: its operator is proven by a signature

A tier says who is asking, not what they may do.
"""

DetectionSignal = Literal[
    "accept-header",
    "ua-database",
    "header-heuristics",
    "delegation-token",
    "rfc9421-signature",
]
"""What contributed to the trust tier."""

TIER_ORDER: dict[TrustTier, int] = {
    "human": 0,
    "suspected-agent": 1,
    "known-agent": 2,
    "verified-agent": 3,
}


def meets_minimum_tier(actual: TrustTier, required: TrustTier) -> bool:
    """Whether a tier is at least as high as the required tier."""
    return TIER_ORDER[actual] >= TIER_ORDER[required]


# ---------------------------------------------------------------------------
# Agent database
# ---------------------------------------------------------------------------

AgentCategory = Literal[
    "training-crawler",
    "search-bot",
    "interactive-agent",
    "browser-agent",
    "traditional-crawler",
]
MatchType = Literal["token", "exact", "prefix", "regex"]


@dataclass(frozen=True)
class AgentEntry:
    """An agent in the User-Agent database."""

    pattern: str
    match_type: MatchType
    agent_name: str
    operator: str
    operator_url: str | None
    category: AgentCategory
    description: str
    verification_support: bool
    first_seen: str | None
    sources: tuple[str, ...]


# ---------------------------------------------------------------------------
# Context of a request
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class VerifiedIdentity:
    """Identity of an agent that signed its request (Web Bot Auth, RFC 9421)."""

    operator_domain: str
    """Host of the operator's key directory."""

    agent_id: str
    """URL of the key directory. It stays the same when keys are rotated."""


@dataclass(frozen=True)
class TenantContext:
    """The user that an agent acts for, from a delegation token."""

    tenant_id: str
    user_id: str
    session_id: str
    granted_scopes: tuple[str, ...]
    expires_at: str
    """ISO 8601 timestamp."""


@dataclass(frozen=True)
class AgentContext:
    """Everything the pipeline knows about a request. Passed to all layers and tools."""

    request_id: str
    received_at: str
    """ISO 8601 timestamp."""

    tier: TrustTier
    tier_reason: str
    """Why the request has this tier, in words."""

    signals: tuple[DetectionSignal, ...]
    user_agent: str
    matched_agent: AgentEntry | None
    verified_identity: VerifiedIdentity | None
    tenant_context: TenantContext | None
    requested_markdown: bool
    """Whether the client asked for markdown in its Accept header."""

    path: str
    """
    URL path, normalized: percent-decoded, without duplicate slashes, dot segments or a
    trailing slash. Path rules match against this value.
    """

    method: str
    headers: Mapping[str, str] = field(repr=False)
    """All request headers with lowercase names."""

    ip: str | None

    @property
    def is_agent(self) -> bool:
        """Whether the request is classified as any kind of agent."""
        return self.tier != "human"

    @property
    def agent_category(self) -> AgentCategory | None:
        """Category of the matched agent."""
        return self.matched_agent.category if self.matched_agent else None


# ---------------------------------------------------------------------------
# Responses
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class EarlyResponse:
    """A response that the pipeline sends itself, instead of the site's route handler."""

    status: int
    headers: dict[str, str]
    """Response headers with lowercase names, including content-type if there is a body."""

    body: bytes


JsonObject = dict[str, Any]
