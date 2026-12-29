"""Web Bot Auth against signatures made in the test, with a fake key directory."""

from __future__ import annotations

import base64
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
from http_message_signatures import HTTPMessageSigner, HTTPSignatureKeyResolver, algorithms

from agentfriendly import (
    AgentFriendlyConfig,
    AgentFriendlyMiddleware,
    AgentRequest,
    DetectionConfig,
    DiscoveryConfig,
)
from agentfriendly.detection import signature_directory
from agentfriendly.detection.pipeline import run_detection_pipeline
from agentfriendly.detection.verifier_web_bot_auth import (
    DIRECTORY_PATH,
    SignatureVerificationResult,
    to_directory_url,
    verify_web_bot_auth,
)

URL = "https://shop.example/catalog?page=2"
OPERATOR_URL = "https://operator.example"
PRIVATE_KEY = Ed25519PrivateKey.from_private_bytes(b"0" * 32)


def json_web_key(private_key: Ed25519PrivateKey) -> dict[str, str]:
    raw = private_key.public_key().public_bytes(Encoding.Raw, PublicFormat.Raw)
    return {
        "kty": "OKP",
        "crv": "Ed25519",
        "x": base64.urlsafe_b64encode(raw).decode().rstrip("="),
        "kid": "the name an operator gives does not matter",
    }


PUBLIC_KEY = json_web_key(PRIVATE_KEY)
KEY_ID = signature_directory._thumbprint(PUBLIC_KEY)


class SigningKey(HTTPSignatureKeyResolver):
    def resolve_private_key(self, key_id: str) -> Ed25519PrivateKey:
        return PRIVATE_KEY


def sign(
    *,
    url: str = URL,
    components: tuple[str, ...] = ("@authority", '"signature-agent";key="agent"'),
    signature_agent: str = f'agent="{OPERATOR_URL}"',
    created: datetime | None = None,
    lifetime: timedelta | None = timedelta(minutes=5),
    tag: str = "web-bot-auth",
    key_id: str = KEY_ID,
) -> AgentRequest:
    created = created or datetime.now(UTC)
    message = httpx.Request("GET", url, headers={"signature-agent": signature_agent})
    signer = HTTPMessageSigner(signature_algorithm=algorithms.ED25519, key_resolver=SigningKey())
    signer.sign(
        message,
        key_id=key_id,
        created=created,
        expires=created + lifetime if lifetime else None,
        tag=tag,
        covered_component_ids=components,
    )
    return AgentRequest("GET", url, dict(message.headers))


@dataclass
class Directory:
    """A fake for the network, which counts requests."""

    response: Callable[[], httpx.Response] = lambda: httpx.Response(
        200, json={"keys": [PUBLIC_KEY]}
    )
    requested_urls: list[str] = field(default_factory=list)


@pytest.fixture(autouse=True)
def directory(monkeypatch: pytest.MonkeyPatch) -> Directory:
    signature_directory.clear_signature_directories()
    fake = Directory()

    def answer(request: httpx.Request) -> httpx.Response:
        fake.requested_urls.append(str(request.url))
        return fake.response()

    original_init = httpx.AsyncClient.__init__

    def init_with_fake_network(client: httpx.AsyncClient, **options: Any) -> None:
        original_init(client, **{**options, "transport": httpx.MockTransport(answer)})

    monkeypatch.setattr(httpx.AsyncClient, "__init__", init_with_fake_network)
    return fake


async def verify(
    request: AgentRequest, trusted: str = "operator.example"
) -> SignatureVerificationResult:
    return await verify_web_bot_auth(request, [trusted])


async def test_valid_signature_is_attributed_to_the_operator(directory: Directory) -> None:
    result = await verify(sign())
    assert result.error_reason is None
    assert result.identity is not None
    assert result.identity.operator_domain == "operator.example"
    assert directory.requested_urls == [f"{OPERATOR_URL}{DIRECTORY_PATH}"]


async def test_pipeline_classifies_a_signed_request_as_verified() -> None:
    config = DetectionConfig(trusted_signature_agents=["operator.example"])
    context = await run_detection_pipeline(sign(), config, "https://shop.example")
    assert context.tier == "verified-agent"
    assert "rfc9421-signature" in context.signals


@pytest.mark.parametrize(
    ("site_url", "tier"),
    [
        ("https://shop.example", "suspected-agent"),
        (None, "suspected-agent"),
        ("https://attacker.example", "verified-agent"),
    ],
)
async def test_signature_for_another_site_is_not_accepted_even_if_the_client_names_that_host(
    site_url: str | None, tier: str
) -> None:
    config = AgentFriendlyConfig(
        detection=DetectionConfig(trusted_signature_agents=["operator.example"]),
        discovery=DiscoveryConfig(site_url=site_url),
    )
    request = sign(url="https://attacker.example/catalog")
    assert (await AgentFriendlyMiddleware(config).identify(request)).tier == tier


async def test_pipeline_explains_why_a_signature_was_not_accepted() -> None:
    context = await run_detection_pipeline(
        sign(), AgentFriendlyConfig().detection, "https://shop.example"
    )
    assert context.tier == "suspected-agent"
    assert "is not a trusted signature agent" in context.tier_reason


async def test_untrusted_directory_is_never_fetched(directory: Directory) -> None:
    result = await verify(sign(signature_agent='agent="https://attacker.example"'))
    assert result.identity is None
    assert directory.requested_urls == []


@pytest.mark.parametrize(
    "signature_agent",
    [
        'agent="http://operator.example"',
        'agent="https://operator.example@attacker.example"',
        'agent="https://operator.example:8443"',
        'agent="https://operator.example/other/keys"',
        'agent="file:///etc/passwd"',
        'agent=("https://operator.example")',
        'other="https://operator.example"',
        "agent=42",
    ],
)
async def test_unusual_signature_agents_are_rejected(
    signature_agent: str, directory: Directory
) -> None:
    request = sign()
    headers = {**request.headers, "signature-agent": signature_agent}
    result = await verify(AgentRequest("GET", URL, headers))
    assert result.identity is None
    assert directory.requested_urls == []


async def test_changed_request_is_rejected() -> None:
    signed = sign(components=("@authority", "@path", '"signature-agent";key="agent"'))
    assert (await verify(signed)).identity is not None
    replayed = AgentRequest("GET", "https://shop.example/admin", signed.headers)
    assert (await verify(replayed)).identity is None


@pytest.mark.parametrize(
    ("options", "error"),
    [
        ({"components": ("@authority",)}, "does not cover the Signature-Agent"),
        ({"components": ("@path", '"signature-agent";key="agent"')}, "does not cover the host"),
        ({"lifetime": None}, "does not expire"),
        ({"created": datetime.now(UTC) - timedelta(minutes=10)}, "in the past"),
        ({"created": datetime.now(UTC) + timedelta(minutes=10)}, "in the future"),
        (
            {"created": datetime.now(UTC) - timedelta(days=2), "lifetime": timedelta(days=30)},
            "exceeds maximum allowable age",
        ),
        ({"tag": "something-else"}, 'No signature with the tag "web-bot-auth"'),
        ({"key_id": "unknown"}, "does not list the key unknown"),
    ],
)
async def test_signature_that_breaks_the_profile_is_rejected(
    options: dict[str, Any], error: str
) -> None:
    result = await verify(sign(**options))
    assert result.identity is None
    assert result.error_reason is not None
    assert error in result.error_reason


async def test_key_of_someone_else_is_rejected(directory: Directory) -> None:
    other_key = json_web_key(Ed25519PrivateKey.from_private_bytes(b"1" * 32))
    # The directory claims that this key has the ID that the signature names.
    directory.response = lambda: httpx.Response(200, json={"keys": [{**other_key, "kid": KEY_ID}]})
    assert (await verify(sign())).identity is None


@pytest.mark.parametrize(
    "headers",
    [
        {"signature-input": ""},
        {"signature-input": "sig=("},
        {"signature-input": "sig=:AAAA:"},
        {"signature": "sig=:AAAA:"},
        {"signature": "sig=text"},
        {"signature": ""},
        {"signature-input": 'sig=();tag="web-bot-auth"'},
    ],
)
async def test_malformed_headers_never_raise(headers: dict[str, str]) -> None:
    request = sign()
    result = await verify(AgentRequest("GET", URL, {**request.headers, **headers}))
    assert result.identity is None
    assert result.error_reason


async def test_directory_is_cached(directory: Directory) -> None:
    await verify(sign())
    await verify(sign())
    assert len(directory.requested_urls) == 1


async def test_unknown_key_does_not_cause_another_fetch(directory: Directory) -> None:
    await verify(sign())
    await verify(sign(key_id="unknown"))
    assert len(directory.requested_urls) == 1


def expire_cache(monkeypatch: pytest.MonkeyPatch, seconds: float) -> None:
    now = signature_directory.time.monotonic()
    monkeypatch.setattr(signature_directory.time, "monotonic", lambda: now + seconds)


async def test_keys_survive_an_outage(
    directory: Directory, monkeypatch: pytest.MonkeyPatch
) -> None:
    await verify(sign())
    directory.response = lambda: httpx.Response(500)
    expire_cache(monkeypatch, 2 * 60 * 60)
    assert (await verify(sign())).identity is not None
    assert len(directory.requested_urls) == 2


async def test_revoked_key_is_forgotten(
    directory: Directory, monkeypatch: pytest.MonkeyPatch
) -> None:
    await verify(sign())
    directory.response = lambda: httpx.Response(200, json={"keys": []})
    expire_cache(monkeypatch, 2 * 60 * 60)
    assert (await verify(sign())).identity is None


async def test_failure_is_cached_briefly(
    directory: Directory, monkeypatch: pytest.MonkeyPatch
) -> None:
    directory.response = lambda: httpx.Response(500)
    assert (await verify(sign())).identity is None
    assert (await verify(sign())).identity is None
    assert len(directory.requested_urls) == 1

    directory.response = lambda: httpx.Response(200, json={"keys": [PUBLIC_KEY]})
    expire_cache(monkeypatch, 61)
    assert (await verify(sign())).identity is not None


@pytest.mark.parametrize(
    "response",
    [
        httpx.Response(302, headers={"location": "https://internal.example/keys"}),
        httpx.Response(200, text="not JSON"),
        httpx.Response(200, json=[PUBLIC_KEY]),
        httpx.Response(200, json={"keys": "none"}),
        httpx.Response(200, json={"keys": [PUBLIC_KEY], "padding": "x" * 64_000}),
    ],
    ids=["redirect", "not JSON", "a list", "keys are not a list", "too large"],
)
async def test_unusable_directory(response: httpx.Response, directory: Directory) -> None:
    directory.response = lambda: response
    assert (await verify(sign())).identity is None
    assert len(directory.requested_urls) == 1


async def test_unsupported_keys_are_skipped(directory: Directory) -> None:
    unsupported = [{"kty": "EC", "crv": "P-256"}, {}, "text", {**PUBLIC_KEY, "crv": "X25519"}]
    directory.response = lambda: httpx.Response(200, json={"keys": [*unsupported, PUBLIC_KEY]})
    assert (await verify(sign())).identity is not None


@pytest.mark.parametrize(
    ("signature_agent", "directory_url"),
    [
        ("chatgpt.com", f"https://chatgpt.com{DIRECTORY_PATH}"),
        ("ChatGPT.com", f"https://chatgpt.com{DIRECTORY_PATH}"),
        ("https://chatgpt.com/", f"https://chatgpt.com{DIRECTORY_PATH}"),
        ("https://chatgpt.com:443", f"https://chatgpt.com{DIRECTORY_PATH}"),
        ("https://a.example:8443/keys?query#hash", "https://a.example:8443/keys"),
    ],
)
def test_directory_url(signature_agent: str, directory_url: str) -> None:
    assert to_directory_url(signature_agent) == directory_url
