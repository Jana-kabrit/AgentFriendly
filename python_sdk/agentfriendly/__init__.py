"""
agentfriendly — make a Python web application agent-friendly.

Quick start with FastAPI (``pip install agentfriendly[fastapi]``)::

    from fastapi import FastAPI
    from agentfriendly import AgentFriendlyConfig
    from agentfriendly.adapters.fastapi import AgentFriendlyMiddleware

    app = FastAPI()
    app.add_middleware(AgentFriendlyMiddleware, config=AgentFriendlyConfig())

See ``agentfriendly.adapters.django`` and ``agentfriendly.adapters.flask`` for the others.
"""

from .access.robots_txt import generate_robots_txt_ai_section
from .analytics import AnalyticsAdapter, AnalyticsEvent
from .config import (
    AccessConfig,
    AgentFriendlyConfig,
    AnalyticsConfig,
    ContentConfig,
    ContentSignalsConfig,
    DetectionConfig,
    DiscoveryConfig,
    FacilitatorConfig,
    LlmsTxtConfig,
    MonetizationConfig,
    MultiTenancyConfig,
    PrivacyConfig,
    RateLimitConfig,
    ToolsConfig,
    X402RouteConfig,
)
from .content.html_to_markdown import html_to_markdown
from .context import get_agent_context
from .middleware import AgentFriendlyMiddleware
from .multitenancy.token_issuer import (
    IssuedToken,
    is_session_revoked,
    issue_delegation_token,
    revoke_session,
    validate_delegation_token,
)
from .request import AgentRequest
from .response import ProcessResult, ResponseChanges, ResponseInstructions
from .tools.registry import ToolDefinition
from .types import (
    AgentContext,
    AgentEntry,
    DetectionSignal,
    EarlyResponse,
    TenantContext,
    TrustTier,
    VerifiedIdentity,
    meets_minimum_tier,
)

__all__ = [
    "AccessConfig",
    "AgentContext",
    "AgentEntry",
    "AgentFriendlyConfig",
    "AgentFriendlyMiddleware",
    "AgentRequest",
    "AnalyticsAdapter",
    "AnalyticsConfig",
    "AnalyticsEvent",
    "ContentConfig",
    "ContentSignalsConfig",
    "DetectionConfig",
    "DetectionSignal",
    "DiscoveryConfig",
    "EarlyResponse",
    "FacilitatorConfig",
    "IssuedToken",
    "LlmsTxtConfig",
    "MonetizationConfig",
    "MultiTenancyConfig",
    "PrivacyConfig",
    "ProcessResult",
    "RateLimitConfig",
    "ResponseChanges",
    "ResponseInstructions",
    "TenantContext",
    "ToolDefinition",
    "ToolsConfig",
    "TrustTier",
    "VerifiedIdentity",
    "X402RouteConfig",
    "generate_robots_txt_ai_section",
    "get_agent_context",
    "html_to_markdown",
    "is_session_revoked",
    "issue_delegation_token",
    "meets_minimum_tier",
    "revoke_session",
    "validate_delegation_token",
]
