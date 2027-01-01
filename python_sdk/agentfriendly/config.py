"""Configuration of the SDK. Everything is optional."""

from __future__ import annotations

import re
from collections.abc import Awaitable, Callable, Mapping
from dataclasses import dataclass, field, fields, is_dataclass
from typing import TYPE_CHECKING, Any, Literal, TypeVar, get_args, get_origin, get_type_hints
from urllib.parse import urlsplit

from .monetization.pricing import MonetizationNetwork, parse_price
from .types import TrustTier

if TYPE_CHECKING:
    from .analytics import AnalyticsAdapter

# ---------------------------------------------------------------------------
# Layer 0: Detection
# ---------------------------------------------------------------------------

DEFAULT_TRUSTED_SIGNATURE_AGENTS = ("chatgpt.com", "agent.bot.goog")
"""Hosts of operators known to sign agent traffic: ChatGPT agent and Google-Agent."""


@dataclass
class DetectionConfig:
    proactive_markdown: Literal["known", "suspected", "verified", False] = "known"
    """
    Which agents receive markdown without sending ``Accept: text/markdown``: agents in the
    database ("known"), also unknown clients that do not look like a browser ("suspected"),
    only agents that prove their identity ("verified"), or none (False).
    """

    custom_agents: list[str] = field(default_factory=list)
    """User-Agent prefixes to recognize as agents beyond the database."""

    header_heuristics: bool = True
    """
    Whether to classify clients without browser-like headers as "suspected-agent". Disable
    this if your own apps or services call the site and must not be affected by agent rules.
    """

    agent_json_accept_header: bool = True
    """Whether ``Accept: application/agent+json`` counts as an agent signal."""

    trusted_signature_agents: list[str] = field(
        default_factory=lambda: list(DEFAULT_TRUSTED_SIGNATURE_AGENTS)
    )
    """
    Operators whose Web Bot Auth signatures are accepted, as a host name or as the https URL
    of a key directory. Agents signed by anyone else are not verified, and their key
    directory is never fetched.
    """


# ---------------------------------------------------------------------------
# Layer 1: Discovery
# ---------------------------------------------------------------------------


@dataclass
class LlmsTxtConfig:
    title: str | None = None
    """Title of the site. Default: its host name."""

    description: str | None = None
    """One-sentence summary of the site."""

    manual_entries: list[dict[str, str]] = field(default_factory=list)
    """
    Pages to list, each with ``url`` and ``description``, and optionally ``title`` (link
    text) and ``section`` (heading).
    """


@dataclass
class DiscoveryConfig:
    site_url: str | None = None
    """
    Public origin of the site, e.g. "https://example.com". Signed requests are only accepted
    for this origin, so agents cannot be verified without it. Generated links use it as well,
    and otherwise the origin of the request.
    """

    llms_txt: LlmsTxtConfig | Literal[False] = field(default_factory=LlmsTxtConfig)
    """Content of /llms.txt, or False to not serve it."""

    agent_json: bool = True
    webagents_md: bool = True
    agent_tools: bool = True


# ---------------------------------------------------------------------------
# Layer 2: Content
# ---------------------------------------------------------------------------


@dataclass
class ContentSignalsConfig:
    """What AI systems may use the content for (https://contentsignals.org)."""

    ai_train: bool = False
    ai_input: bool = True
    search: bool = True


@dataclass
class ContentConfig:
    markdown: bool = True
    """Whether to convert HTML responses to markdown for agents."""

    signals: ContentSignalsConfig = field(default_factory=ContentSignalsConfig)

    exclude_from_markdown: list[str] = field(default_factory=list)
    """
    Path patterns that are never converted. Paths with an ``api`` segment and paths ending
    in ``.json`` are always excluded.
    """

    token_header: bool = True
    """Whether to send the estimated token count as ``x-markdown-tokens``."""

    strip_selectors: list[str] = field(default_factory=list)
    """CSS selectors to remove before conversion, in addition to the built-in list."""


# ---------------------------------------------------------------------------
# Layer 3: Analytics
# ---------------------------------------------------------------------------


@dataclass
class AnalyticsConfig:
    """Analytics are off unless ``adapter`` or ``webhook_url`` is set."""

    adapter: AnalyticsAdapter | None = None
    """Your own storage backend."""

    webhook_url: str | None = None
    """URL that receives each batch of events as a JSON POST request."""

    webhook_headers: dict[str, str] = field(default_factory=dict)
    track_llm_referrals: bool = True
    batch_size: int = 50
    flush_interval_seconds: float = 5.0


# ---------------------------------------------------------------------------
# Layer 4: Access Control
# ---------------------------------------------------------------------------

AgentTypePolicy = Literal["deny-all", "allow-public", "allow-all"]
"""
- ``deny-all``: refuse every request
- ``allow-public``: only paths in ``allow`` (or all, if it is empty) that are not denied
- ``allow-all``: no restriction beyond the route rules
"""


@dataclass
class RateLimitConfig:
    max_requests: int = 100
    window_seconds: int = 60
    key_by: Literal["identity", "ip", "ua"] = "identity"
    """
    What to count by: the verified agent, or the IP address if the agent is not verified
    ("identity"); always the IP address ("ip"); or the User-Agent string ("ua").
    """


@dataclass
class AccessConfig:
    deny: list[str] = field(default_factory=list)
    """Path patterns that agents may not access, e.g. ``["/admin/**"]``."""

    allow: list[str] = field(default_factory=list)
    """Path patterns that agents may access even if they match ``deny``."""

    agent_types: dict[str, AgentTypePolicy] = field(default_factory=dict)
    """Policies per agent category, or for "suspected-agent"."""

    operators: dict[str, AgentTypePolicy] = field(default_factory=dict)
    """Policies per operator name in the database, or per domain of a verified agent."""

    rate_limit: RateLimitConfig | None = None
    """Request limit for agents. People are never limited."""


# ---------------------------------------------------------------------------
# Layer 5: Privacy
# ---------------------------------------------------------------------------


@dataclass
class PrivacyConfig:
    enabled: bool = False
    """Whether to mask personal data in text and JSON responses to agents."""

    additional_patterns: list[re.Pattern[str]] = field(default_factory=list)
    apply_to_routes: list[str] = field(default_factory=lambda: ["**"])
    exclude_routes: list[str] = field(default_factory=list)


# ---------------------------------------------------------------------------
# Layer 6: Tools
# ---------------------------------------------------------------------------


@dataclass
class ToolsConfig:
    enabled: bool = True
    base_path: str = "/agent"
    """Path below which the tool endpoints live."""


# ---------------------------------------------------------------------------
# Layer 7: Monetization
# ---------------------------------------------------------------------------


@dataclass
class X402RouteConfig:
    price: str | float
    """Price per request in USDC, e.g. ``"$0.001"``."""

    network: MonetizationNetwork | None = None
    description: str | None = None
    to: str | None = None
    """Wallet that receives the payment. Default: ``MonetizationConfig.wallet_address``."""


@dataclass
class FacilitatorConfig:
    """The service that verifies and executes x402 payments."""

    url: str
    """Base URL, e.g. ``https://x402.org/facilitator`` (test networks only)."""

    create_headers: Callable[[str], Awaitable[Mapping[str, str]]] | None = None
    """Creates authentication headers for an endpoint, if the facilitator needs them."""


@dataclass
class MonetizationConfig:
    enabled: bool = False
    wallet_address: str | None = None
    network: MonetizationNetwork = "base-mainnet"
    facilitator: FacilitatorConfig | None = None
    """Verifies and executes payments. Required for x402."""

    routes: dict[str, X402RouteConfig] = field(default_factory=dict)
    """Prices by path pattern with an optional method, e.g. ``"GET /reports/**"``."""

    exempt: list[str] = field(default_factory=list)
    """
    Requests that do not have to pay. An entry that starts with "/" is a path pattern; any
    other entry is the domain or agent ID of a verified agent.
    """

    tollbit_paywall_subdomain: str | None = None
    """
    Send agents to a TollBit paywall instead of asking for an x402 payment. Priced routes
    then redirect to the same path on this host.
    """


# ---------------------------------------------------------------------------
# Layer 8: Multi-Tenancy
# ---------------------------------------------------------------------------


@dataclass
class MultiTenancyConfig:
    enabled: bool = False
    token_secret: str | None = None
    """Secret that signs the tokens. At least 32 bytes; keep it out of the code."""

    session_ttl_seconds: int = 3600


# ---------------------------------------------------------------------------
# Root Config
# ---------------------------------------------------------------------------

_MIN_TOKEN_SECRET_BYTES = 32
"""HS256 keys shorter than the hash output weaken the signature (RFC 7518, section 3.2)."""


@dataclass
class AgentFriendlyConfig:
    """
    Root configuration object.

    Example::

        AgentFriendlyConfig(
            access=AccessConfig(
                deny=["/admin/**"], agent_types={"training-crawler": "deny-all"}
            ),
        )
    """

    detection: DetectionConfig = field(default_factory=DetectionConfig)
    discovery: DiscoveryConfig = field(default_factory=DiscoveryConfig)
    content: ContentConfig = field(default_factory=ContentConfig)
    analytics: AnalyticsConfig = field(default_factory=AnalyticsConfig)
    access: AccessConfig = field(default_factory=AccessConfig)
    privacy: PrivacyConfig = field(default_factory=PrivacyConfig)
    tools: ToolsConfig = field(default_factory=ToolsConfig)
    monetization: MonetizationConfig = field(default_factory=MonetizationConfig)
    multi_tenancy: MultiTenancyConfig = field(default_factory=MultiTenancyConfig)

    debug: bool = False
    """
    Adds x-agentfriendly-* response headers and the /agent-debug endpoint, which show how a
    request was classified. Never enable this in production.
    """

    min_agent_tier: TrustTier = "suspected-agent"
    """
    Lowest tier that access rules, rate limits and prices apply to. Requests below it pass
    like those of people.
    """

    def validate(self) -> None:
        """
        Raise ``ValueError`` if a layer is enabled without what it needs to do its job.
        Failing at startup is better than a paywall or a token check that silently does
        nothing.
        """
        for signature_agent in self.detection.trusted_signature_agents:
            url = signature_agent if "://" in signature_agent else f"https://{signature_agent}"
            _require(
                re.fullmatch(r"https://[^\s/]+(/\S*)?", url) is not None
                and bool(urlsplit(url).hostname),
                f'detection.trusted_signature_agents has "{signature_agent}", '
                "which is not a host or https URL",
            )

        site_url = self.discovery.site_url
        if site_url is not None:
            _require(
                re.fullmatch(r"https?://[^\s/]+(/\S*)?", site_url) is not None,
                f'discovery.site_url is "{site_url}", which is not a URL like '
                '"https://example.com"',
            )

        rate_limit = self.access.rate_limit
        if rate_limit is not None:
            _require(
                rate_limit.max_requests > 0, "access.rate_limit.max_requests has to be positive"
            )
            _require(
                rate_limit.window_seconds > 0,
                "access.rate_limit.window_seconds has to be positive",
            )

        if self.multi_tenancy.enabled:
            secret = (self.multi_tenancy.token_secret or "").encode()
            _require(
                len(secret) >= _MIN_TOKEN_SECRET_BYTES,
                f"multi_tenancy.token_secret has to be at least {_MIN_TOKEN_SECRET_BYTES} "
                "bytes long",
            )

        if self.monetization.enabled:
            for route in self.monetization.routes.values():
                parse_price(route.price)
            if self.monetization.tollbit_paywall_subdomain is None:
                _require(
                    bool(self.monetization.wallet_address),
                    "monetization.wallet_address is required",
                )
                _require(
                    self.monetization.facilitator is not None,
                    "monetization.facilitator is required: without it, payments cannot be verified",
                )

    @classmethod
    def from_dict(cls, values: Mapping[str, Any]) -> AgentFriendlyConfig:
        """
        Create a configuration from nested dictionaries, as used in Django settings.
        Raises ``ValueError`` for an option that does not exist.
        """
        return _build(cls, values, "")


def _require(condition: bool, message: str) -> None:
    if not condition:
        raise ValueError(f"[agentfriendly] Invalid configuration: {message}")


_Section = TypeVar("_Section")


def _build(section: type[_Section], values: Mapping[str, Any], path: str) -> _Section:
    """Turn dictionaries into the dataclasses that the type hints ask for."""
    known_names = {option.name for option in fields(section)}  # type: ignore[arg-type]
    for name in values:
        _require(name in known_names, f'"{path}{name}" is not an option')

    # Resolved here rather than at import time, where the adapter type is not available.
    type_hints = get_type_hints(section, localns={"AnalyticsAdapter": object})
    return section(
        **{
            name: _convert(type_hints[name], value, f"{path}{name}")
            for name, value in values.items()
        }
    )


def _convert(type_hint: Any, value: Any, path: str) -> Any:
    if not isinstance(value, Mapping):
        return value
    if get_origin(type_hint) is dict:
        _, item_type = get_args(type_hint)
        return {name: _convert(item_type, item, f"{path}[{name}]") for name, item in value.items()}
    # An option is a dataclass, or a union of one with None or False.
    for candidate in (type_hint, *get_args(type_hint)):
        if is_dataclass(candidate) and isinstance(candidate, type):
            return _build(candidate, value, f"{path}.")
    return value
