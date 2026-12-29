"""Cases that the TypeScript and Python SDKs both have to pass. See /conformance."""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any

import http_message_signatures.signatures as signature_library
import httpx
import pytest

from agentfriendly import (
    AgentFriendlyConfig,
    AgentFriendlyMiddleware,
    AgentRequest,
    DiscoveryConfig,
    LlmsTxtConfig,
    MultiTenancyConfig,
    PrivacyConfig,
    ToolDefinition,
    html_to_markdown,
    validate_delegation_token,
)
from agentfriendly.access.path_patterns import matches_any_pattern
from agentfriendly.detection import signature_directory
from agentfriendly.detection.signal_accept_header import analyze_accept_header
from agentfriendly.detection.signal_ua_database import match_user_agent
from agentfriendly.detection.verifier_web_bot_auth import DIRECTORY_PATH, verify_web_bot_auth
from agentfriendly.privacy.masker import mask_json, mask_text

from .support import create_context, create_request, read_fixture

DELEGATION_TOKENS = read_fixture("delegation-tokens.json")
DISCOVERY = read_fixture("discovery.json")
HTML_PAGES = read_fixture("html.json")["cases"]
ACCEPT_HEADERS = read_fixture("accept-headers.json")["cases"]
PATH_PATTERNS = read_fixture("path-patterns.json")["cases"]
PII = read_fixture("pii.json")
REQUESTS = read_fixture("requests.json")["cases"]
USER_AGENTS = read_fixture("user-agents.json")
WEB_BOT_AUTH = read_fixture("web-bot-auth.json")


def by_label(cases: list[dict[str, Any]]) -> Any:
    return pytest.mark.parametrize("case", cases, ids=[case["label"] for case in cases])


@by_label(ACCEPT_HEADERS)
def test_accept_header(case: dict[str, Any]) -> None:
    assert analyze_accept_header(case["accept"]).prefers_markdown is case["prefersMarkdown"]


@by_label(REQUESTS)
async def test_trust_tier(case: dict[str, Any]) -> None:
    context = await create_context(headers=case["headers"])
    assert context.tier == case["tier"], context.tier_reason
    assert context.is_agent is (case["tier"] != "human")


@pytest.mark.parametrize(
    "case",
    [*USER_AGENTS["agents"], *USER_AGENTS["traditionalCrawlers"], *USER_AGENTS["noMatch"]],
    ids=lambda case: case.get("agentName") or case["label"],
)
def test_user_agent(case: dict[str, str]) -> None:
    agent = match_user_agent(case["userAgent"])
    assert (agent.agent_name if agent else None) == case.get("agentName")


@pytest.mark.parametrize(
    "case", PATH_PATTERNS, ids=lambda case: f"{case['pattern']} against {case['path']}"
)
def test_path_pattern(case: dict[str, Any]) -> None:
    assert matches_any_pattern(case["path"], [case["pattern"]]) is case["matches"]


@pytest.mark.parametrize("path", DISCOVERY["files"])
async def test_discovery_file(path: str) -> None:
    site = DISCOVERY["site"]
    llms_txt = LlmsTxtConfig(site["title"], site["description"], site["manualEntries"])
    config = AgentFriendlyConfig(discovery=DiscoveryConfig(llms_txt=llms_txt))
    agent_friendly = AgentFriendlyMiddleware(config)
    for tool in DISCOVERY["tools"]:
        definition = ToolDefinition(
            name=tool["name"],
            description=tool["description"],
            schema=tool.get("schema"),
            version=tool.get("version", "1.0.0"),
            tenant_scoped=tool.get("tenantScoped", False),
            price=tool.get("price"),
            min_tier=tool.get("minTier", "known-agent"),
            tags=tool.get("tags", []),
        )
        agent_friendly.register_tool(definition, lambda *_: None)

    response = (await agent_friendly.process(create_request(path))).early_response
    assert response is not None
    assert response.body.decode() == DISCOVERY["files"][path]


@pytest.mark.parametrize("sdk", DELEGATION_TOKENS["tokens"])
def test_delegation_token(sdk: str) -> None:
    config = MultiTenancyConfig(enabled=True, token_secret=DELEGATION_TOKENS["secret"])
    result = validate_delegation_token(DELEGATION_TOKENS["tokens"][sdk], config)
    assert result.tenant_context is not None, result.error_reason
    assert result.tenant_context.user_id == DELEGATION_TOKENS["userId"]
    assert result.tenant_context.tenant_id == DELEGATION_TOKENS["tenantId"]
    assert list(result.tenant_context.granted_scopes) == DELEGATION_TOKENS["grantedScopes"]


@by_label(HTML_PAGES)
def test_html_to_markdown(case: dict[str, str]) -> None:
    result = html_to_markdown(case["html"], "https://shop.example/docs/intro")
    assert result.markdown == case["markdown"]


@by_label(PII["text"])
def test_pii_in_text(case: dict[str, str]) -> None:
    assert mask_text(case["input"], PrivacyConfig(enabled=True)) == case["output"]


@by_label(PII["json"])
def test_pii_in_json(case: dict[str, str]) -> None:
    assert mask_json(case["input"], PrivacyConfig(enabled=True)) == case["output"]


class TestWebBotAuthVectors:
    """The official test vectors, one minute after they were created."""

    host = WEB_BOT_AUTH["signatureAgentHost"]
    signed_by_agent = [
        case for case in WEB_BOT_AUTH["cases"] if "signature-agent" in case["headers"]
    ]
    without_agent = [
        case for case in WEB_BOT_AUTH["cases"] if "signature-agent" not in case["headers"]
    ]

    @pytest.fixture(autouse=True)
    def prepare(self, case: dict[str, Any], monkeypatch: pytest.MonkeyPatch) -> None:
        signature_directory.clear_signature_directories()

        class FrozenDatetime(datetime):
            @classmethod
            def now(cls, tz: Any = None) -> datetime:
                created = datetime.fromtimestamp(case["createdMs"] / 1000, tz)
                return created + timedelta(minutes=1)

        monkeypatch.setattr(signature_library.datetime, "datetime", FrozenDatetime)

        async def serve_directory(
            _client: httpx.AsyncClient, url: str, **_options: Any
        ) -> httpx.Response:
            assert url == f"https://{self.host}{DIRECTORY_PATH}"
            return httpx.Response(200, json={"keys": [case["publicKey"]]})

        monkeypatch.setattr(httpx.AsyncClient, "get", serve_directory)

    @by_label(signed_by_agent)
    async def test_accepts_signature(self, case: dict[str, Any]) -> None:
        request = AgentRequest("GET", case["targetUrl"], case["headers"])
        result = await verify_web_bot_auth(request, [self.host])
        assert result.error_reason is None
        assert result.identity is not None
        assert result.identity.operator_domain == self.host
        assert result.identity.agent_id == f"https://{self.host}{DIRECTORY_PATH}"

    @by_label(signed_by_agent)
    async def test_rejects_signature_on_another_host(self, case: dict[str, Any]) -> None:
        request = AgentRequest("GET", "https://other.example/path/to/resource", case["headers"])
        result = await verify_web_bot_auth(request, [self.host])
        assert result.identity is None

    @by_label(without_agent)
    async def test_does_not_attribute_signature_to_anyone(self, case: dict[str, Any]) -> None:
        request = AgentRequest("GET", case["targetUrl"], case["headers"])
        result = await verify_web_bot_auth(request, [self.host])
        assert result.identity is None
        assert result.error_reason == "The Signature-Agent header is missing"
