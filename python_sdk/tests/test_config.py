"""Configuration: defaults, validation and dictionaries."""

from __future__ import annotations

from typing import Any

import pytest

from agentfriendly import (
    AccessConfig,
    AgentFriendlyConfig,
    AgentFriendlyMiddleware,
    DetectionConfig,
    DiscoveryConfig,
    FacilitatorConfig,
    LlmsTxtConfig,
    MonetizationConfig,
    MultiTenancyConfig,
    RateLimitConfig,
    X402RouteConfig,
)

FACILITATOR = {"url": "https://facilitator.example"}


def test_defaults_are_valid_and_not_shared() -> None:
    first, second = AgentFriendlyConfig(), AgentFriendlyConfig()
    first.validate()
    first.access.deny.append("/admin")
    first.detection.trusted_signature_agents.append("operator.example")
    assert second.access.deny == []
    assert "operator.example" not in second.detection.trusted_signature_agents


@pytest.mark.parametrize(
    ("config", "message"),
    [
        ({"access": {"rate_limit": {"max_requests": 0}}}, "max_requests has to be positive"),
        ({"access": {"rate_limit": {"window_seconds": 0}}}, "window_seconds has to be positive"),
        ({"multi_tenancy": {"enabled": True}}, "token_secret has to be at least 32 bytes"),
        (
            {"multi_tenancy": {"enabled": True, "token_secret": "short"}},
            "token_secret has to be at least 32 bytes",
        ),
        ({"monetization": {"enabled": True, "facilitator": FACILITATOR}}, "wallet_address"),
        ({"monetization": {"enabled": True, "wallet_address": "0x1"}}, "facilitator is required"),
        (
            {
                "monetization": {
                    "enabled": True,
                    "wallet_address": "0x1",
                    "facilitator": FACILITATOR,
                    "routes": {"/a": {"price": "free"}},
                }
            },
            "Invalid price 'free'",
        ),
        (
            {"detection": {"trusted_signature_agents": ["http://a.example"]}},
            'has "http://a.example", which is not a host or https URL',
        ),
        ({"detection": {"trusted_signature_agents": [""]}}, "not a host or https URL"),
        ({"detection": {"trusted_signature_agents": ["a b"]}}, "not a host or https URL"),
        ({"discovery": {"site_url": "shop.example"}}, "which is not a URL like"),
    ],
)
def test_unusable_configuration(config: dict[str, Any], message: str) -> None:
    with pytest.raises(ValueError, match=message.replace("[", r"\[").replace("(", r"\(")):
        AgentFriendlyMiddleware(AgentFriendlyConfig.from_dict(config))


def test_disabled_layers_are_not_validated() -> None:
    AgentFriendlyConfig(
        monetization=MonetizationConfig(routes={"/a": X402RouteConfig("free")}),
        multi_tenancy=MultiTenancyConfig(token_secret="short"),
    ).validate()


def test_from_dict_builds_every_level() -> None:
    config = AgentFriendlyConfig.from_dict(
        {
            "debug": True,
            "min_agent_tier": "known-agent",
            "detection": {"proactive_markdown": False},
            "discovery": {"llms_txt": {"title": "Shop"}, "agent_json": False},
            "access": {
                "deny": ["/admin/**"],
                "operators": {"OpenAI": "deny-all"},
                "rate_limit": {"max_requests": 5},
            },
            "monetization": {
                "routes": {"/a": {"price": "$1"}},
                "facilitator": FACILITATOR,
            },
        }
    )
    assert config == AgentFriendlyConfig(
        debug=True,
        min_agent_tier="known-agent",
        detection=DetectionConfig(proactive_markdown=False),
        discovery=DiscoveryConfig(llms_txt=LlmsTxtConfig(title="Shop"), agent_json=False),
        access=AccessConfig(
            deny=["/admin/**"],
            operators={"OpenAI": "deny-all"},
            rate_limit=RateLimitConfig(max_requests=5),
        ),
        monetization=MonetizationConfig(
            routes={"/a": X402RouteConfig("$1")},
            facilitator=FacilitatorConfig("https://facilitator.example"),
        ),
    )


def test_from_dict_keeps_objects() -> None:
    access = AccessConfig(deny=["/a"])
    llms_txt = {"llms_txt": False}
    config = AgentFriendlyConfig.from_dict({"access": access, "discovery": llms_txt})
    assert config.access is access
    assert config.discovery.llms_txt is False


@pytest.mark.parametrize(
    ("values", "path"),
    [
        ({"acess": {}}, '"acess"'),
        ({"access": {"denny": []}}, '"access.denny"'),
        ({"access": {"rate_limit": {"max": 1}}}, '"access.rate_limit.max"'),
        (
            {"monetization": {"routes": {"/a": {"cost": 1}}}},
            r'"monetization.routes\[/a\].cost"',
        ),
    ],
)
def test_from_dict_refuses_unknown_options(values: dict[str, Any], path: str) -> None:
    with pytest.raises(ValueError, match=f"{path} is not an option"):
        AgentFriendlyConfig.from_dict(values)


def test_adapters_accept_a_configuration_or_an_instance() -> None:
    instance = AgentFriendlyMiddleware()
    assert AgentFriendlyMiddleware.create(instance) is instance
    config = AgentFriendlyConfig(debug=True)
    assert AgentFriendlyMiddleware.create(config).config is config
    assert AgentFriendlyMiddleware.create().config == AgentFriendlyConfig()
