"""Layer 7: x402 payments against a fake facilitator."""

from __future__ import annotations

import base64
import json
from collections.abc import Iterator
from dataclasses import dataclass, field
from typing import Any

import httpx
import pytest

from agentfriendly import (
    AgentFriendlyConfig,
    AgentFriendlyMiddleware,
    FacilitatorConfig,
    MonetizationConfig,
    ToolDefinition,
    VerifiedIdentity,
    X402RouteConfig,
)
from agentfriendly.monetization.pricing import (
    find_matching_pricing,
    is_exempt_from_payment,
    parse_price,
    units_to_usdc,
)
from agentfriendly.response import ProcessResult

from .support import CHROME_HEADERS, GPTBOT_HEADERS, create_context, create_request

WALLET = "0x209693Bc6afc0C5328bA36FaF03C514EF312287C"
FACILITATOR_URL = "https://facilitator.example/x402"
RECEIPT = {"success": True, "transaction": "0xabc", "network": "eip155:84532", "payer": "0xdef"}


@dataclass
class Facilitator:
    """A fake facilitator, which records what it is asked."""

    answers: dict[str, httpx.Response] = field(default_factory=dict)
    requests: list[tuple[str, dict[str, Any] | None]] = field(default_factory=list)
    headers: list[httpx.Headers] = field(default_factory=list)

    def handle(self, request: httpx.Request) -> httpx.Response:
        endpoint = str(request.url).removeprefix(f"{FACILITATOR_URL}/")
        self.requests.append((endpoint, json.loads(request.content) if request.content else None))
        self.headers.append(request.headers)
        return self.answers[endpoint]

    @property
    def endpoints(self) -> list[str]:
        return [endpoint for endpoint, _ in self.requests]


@pytest.fixture
def facilitator(monkeypatch: pytest.MonkeyPatch) -> Iterator[Facilitator]:
    fake = Facilitator(
        {
            "verify": httpx.Response(200, json={"isValid": True, "payer": "0xdef"}),
            "settle": httpx.Response(200, json=RECEIPT),
        }
    )
    original_init = httpx.AsyncClient.__init__

    def init_with_fake_network(client: httpx.AsyncClient, **options: Any) -> None:
        original_init(client, **{**options, "transport": httpx.MockTransport(fake.handle)})

    monkeypatch.setattr(httpx.AsyncClient, "__init__", init_with_fake_network)
    yield fake


def create_middleware(**options: Any) -> AgentFriendlyMiddleware:
    settings: dict[str, Any] = {
        "enabled": True,
        "wallet_address": WALLET,
        "network": "base-sepolia",
        "facilitator": FacilitatorConfig(f"{FACILITATOR_URL}/"),
        "routes": {"GET /reports/**": X402RouteConfig("$0.01", description="Market report")},
        **options,
    }
    return AgentFriendlyMiddleware(AgentFriendlyConfig(monetization=MonetizationConfig(**settings)))


def decode(header: str) -> dict[str, Any]:
    decoded: dict[str, Any] = json.loads(base64.b64decode(header))
    return decoded


def encode(value: Any) -> str:
    return base64.b64encode(json.dumps(value).encode()).decode()


async def request_page(
    agent_friendly: AgentFriendlyMiddleware,
    payment: Any = None,
    path: str = "/reports/2026",
    headers: dict[str, str] = GPTBOT_HEADERS,
    method: str = "GET",
) -> ProcessResult:
    payment_headers = {}
    if payment is not None:
        payment_headers = {
            "payment-signature": payment if isinstance(payment, str) else encode(payment)
        }
    return await agent_friendly.process(
        create_request(path, {**headers, **payment_headers}, method=method)
    )


async def create_payment(agent_friendly: AgentFriendlyMiddleware, **changes: Any) -> dict[str, Any]:
    """What an x402 client sends after it has read the terms."""
    response = (await request_page(agent_friendly)).early_response
    assert response is not None
    accepted = decode(response.headers["payment-required"])["accepts"][0]
    return {
        "x402Version": 2,
        "accepted": {**accepted, **changes},
        "payload": {"signature": "0x1", "authorization": {"nonce": "0x2"}},
    }


async def test_terms(facilitator: Facilitator) -> None:
    response = (await request_page(create_middleware())).early_response
    assert response is not None
    assert response.status == 402
    assert response.headers["cache-control"] == "no-store"
    assert decode(response.headers["payment-required"]) == {
        "x402Version": 2,
        "error": "PAYMENT-SIGNATURE header is required",
        "resource": {"url": "https://shop.example/reports/2026", "description": "Market report"},
        "accepts": [
            {
                "scheme": "exact",
                "network": "eip155:84532",
                "amount": "10000",
                "asset": "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
                "payTo": WALLET,
                "maxTimeoutSeconds": 120,
                "extra": {"name": "USDC", "version": "2"},
            }
        ],
    }
    text = response.body.decode()
    assert "$0.01 USDC per request" in text
    assert "Market report" in text
    assert facilitator.requests == []


async def test_mainnet_uses_the_name_of_the_token_contract(facilitator: Facilitator) -> None:
    response = (await request_page(create_middleware(network="base-mainnet"))).early_response
    assert response is not None
    terms = decode(response.headers["payment-required"])["accepts"][0]
    assert terms["network"] == "eip155:8453"
    assert terms["extra"] == {"name": "USD Coin", "version": "2"}


async def test_payment_is_verified_first_and_settled_last(facilitator: Facilitator) -> None:
    agent_friendly = create_middleware()
    payment = await create_payment(agent_friendly)
    result = await request_page(agent_friendly, payment)
    assert result.early_response is None
    assert facilitator.endpoints == ["verify"]
    assert facilitator.requests[0][1] == {
        "x402Version": 2,
        "paymentPayload": payment,
        "paymentRequirements": payment["accepted"],
    }

    response_headers = {"content-type": "application/pdf", "cache-control": "public, max-age=60"}
    changes = await agent_friendly.finalize(result, 200, response_headers, b"%PDF")
    assert facilitator.endpoints == ["verify", "settle"]
    assert (changes.status, changes.body) == (200, b"%PDF")
    assert decode(changes.headers["payment-response"]) == RECEIPT
    assert changes.headers["cache-control"] == "private"


async def test_strict_cache_control_is_kept(facilitator: Facilitator) -> None:
    agent_friendly = create_middleware()
    result = await request_page(agent_friendly, await create_payment(agent_friendly))
    changes = await agent_friendly.finalize(result, 200, {"cache-control": "no-store"}, b"")
    assert changes.headers["cache-control"] == "no-store"


@pytest.mark.parametrize("status", [404, 500, 302])
async def test_failed_requests_are_not_charged(status: int, facilitator: Facilitator) -> None:
    agent_friendly = create_middleware()
    result = await request_page(agent_friendly, await create_payment(agent_friendly))
    changes = await agent_friendly.finalize(result, status, {}, b"")
    assert changes.status == status
    assert "payment-response" not in changes.headers
    assert "settle" not in facilitator.endpoints


async def test_content_is_withheld_if_the_payment_does_not_settle(
    facilitator: Facilitator,
) -> None:
    failure = {"success": False, "errorReason": "insufficient_funds", "transaction": ""}
    facilitator.answers["settle"] = httpx.Response(402, json=failure)
    agent_friendly = create_middleware()
    result = await request_page(agent_friendly, await create_payment(agent_friendly))
    headers = {"content-type": "text/plain", "x-secret": "in the header"}
    changes = await agent_friendly.finalize(result, 200, headers, b"the paid content")
    assert changes.status == 402
    assert b"the paid content" not in changes.body
    assert b"insufficient_funds" in changes.body
    assert "x-secret" in changes.removed_headers
    assert decode(changes.headers["payment-response"]) == failure


@pytest.mark.parametrize(
    "answer",
    [
        httpx.Response(500, text="Internal error"),
        httpx.Response(200, text="<html>"),
        httpx.Response(200, json=["unexpected"]),
    ],
    ids=["error", "not JSON", "a list"],
)
@pytest.mark.parametrize("endpoint", ["verify", "settle"])
async def test_outage_of_the_facilitator(
    endpoint: str, answer: httpx.Response, facilitator: Facilitator
) -> None:
    facilitator.answers[endpoint] = answer
    agent_friendly = create_middleware()
    result = await request_page(agent_friendly, await create_payment(agent_friendly))
    if endpoint == "verify":
        assert result.early_response is not None
        assert result.early_response.status == 503
        assert result.early_response.headers["retry-after"] == "30"
    else:
        changes = await agent_friendly.finalize(result, 200, {}, b"the paid content")
        assert changes.status == 503
        assert b"the paid content" not in changes.body


@pytest.mark.parametrize(
    "answer",
    [
        httpx.Response(200, json={"isValid": False, "invalidReason": "insufficient_funds"}),
        httpx.Response(400, json={"isValid": False, "invalidReason": "insufficient_funds"}),
        httpx.Response(200, json={"isValid": "true", "invalidReason": "insufficient_funds"}),
    ],
)
async def test_rejected_payment(answer: httpx.Response, facilitator: Facilitator) -> None:
    facilitator.answers["verify"] = answer
    agent_friendly = create_middleware()
    response = (
        await request_page(agent_friendly, await create_payment(agent_friendly))
    ).early_response
    assert response is not None
    assert response.status == 402
    assert decode(response.headers["payment-required"])["error"] == "insufficient_funds"


@pytest.mark.parametrize(
    "changes",
    [
        {"amount": "1"},
        {"payTo": "0x0000000000000000000000000000000000000001"},
        {"asset": "0x0000000000000000000000000000000000000002"},
        {"network": "eip155:1"},
        {"scheme": "upto"},
        {"amount": 10000},
        {"payTo": None},
    ],
)
async def test_payment_for_other_terms_never_reaches_the_facilitator(
    changes: dict[str, Any], facilitator: Facilitator
) -> None:
    agent_friendly = create_middleware()
    payment = await create_payment(agent_friendly, **changes)
    response = (await request_page(agent_friendly, payment)).early_response
    assert response is not None
    assert response.status == 402
    assert facilitator.requests == []


async def test_addresses_are_compared_without_their_checksum(facilitator: Facilitator) -> None:
    agent_friendly = create_middleware()
    payment = await create_payment(agent_friendly, payTo=WALLET.lower())
    assert (await request_page(agent_friendly, payment)).early_response is None


@pytest.mark.parametrize(
    "payment",
    [
        "not base64!",
        "é",
        encode("text"),
        encode(None),
        encode({"x402Version": 1, "accepted": {}, "payload": {}}),
        encode({"x402Version": 2, "accepted": [], "payload": {}}),
        encode({"x402Version": 2, "accepted": {}}),
        encode({"verified": True}),
    ],
)
async def test_malformed_payment(payment: str, facilitator: Facilitator) -> None:
    response = (await request_page(create_middleware(), payment)).early_response
    assert response is not None
    assert response.status == 400
    assert facilitator.requests == []


async def test_facilitator_headers(facilitator: Facilitator) -> None:
    async def create_headers(endpoint: str) -> dict[str, str]:
        return {"authorization": f"Bearer for {endpoint}"}

    agent_friendly = create_middleware(
        facilitator=FacilitatorConfig(FACILITATOR_URL, create_headers)
    )
    await request_page(agent_friendly, await create_payment(agent_friendly))
    assert facilitator.headers[0]["authorization"] == "Bearer for verify"


async def test_solana_terms_contain_the_fee_payer(facilitator: Facilitator) -> None:
    network = "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp"
    kinds = [
        {"x402Version": 1, "scheme": "exact", "network": "solana"},
        {"x402Version": 2, "scheme": "exact", "network": network, "extra": {"feePayer": "F"}},
    ]
    agent_friendly = create_middleware(network="solana-mainnet", wallet_address="S")

    facilitator.answers["supported"] = httpx.Response(500)
    response = (await request_page(agent_friendly)).early_response
    assert response is not None
    assert response.status == 503

    facilitator.answers["supported"] = httpx.Response(200, json={"kinds": kinds})
    for _ in range(2):
        response = (await request_page(agent_friendly)).early_response
        assert response is not None
        terms = decode(response.headers["payment-required"])["accepts"][0]
        assert terms["extra"] == {"feePayer": "F"}
    assert facilitator.endpoints == ["supported", "supported"], "The answer is cached"


async def test_who_does_not_have_to_pay(facilitator: Facilitator) -> None:
    agent_friendly = create_middleware(exempt=["/reports/free"])
    assert (await request_page(agent_friendly, headers=CHROME_HEADERS)).early_response is None
    assert (await request_page(agent_friendly, path="/other")).early_response is None
    assert (await request_page(agent_friendly, path="/reports/free")).early_response is None
    assert (await request_page(agent_friendly, method="POST")).early_response is None
    assert (await request_page(agent_friendly)).early_response is not None


async def test_only_a_proven_name_is_exempt() -> None:
    context = await create_context()
    exempt = ["GPTBot", "OpenAI", "operator.example"]
    assert not is_exempt_from_payment(context, exempt)
    object.__setattr__(
        context, "verified_identity", VerifiedIdentity("operator.example", "https://id.example")
    )
    assert is_exempt_from_payment(context, exempt)
    assert is_exempt_from_payment(context, ["https://id.example"])


async def test_paid_tool(facilitator: Facilitator) -> None:
    agent_friendly = create_middleware(routes={})
    calls: list[dict[str, Any]] = []

    def handler(tool_input: dict[str, Any], _context: Any) -> str:
        calls.append(tool_input)
        return "result"

    agent_friendly.register_tool(ToolDefinition("lookup", "Look up", price="$0.02"), handler)
    path = "/agent/tools/lookup"
    response = (await request_page(agent_friendly, path=path, method="POST")).early_response
    assert response is not None
    assert response.status == 402
    assert calls == []

    terms = decode(response.headers["payment-required"])["accepts"][0]
    assert terms["amount"] == "20000"
    payment = {"x402Version": 2, "accepted": terms, "payload": {}}
    response = (
        await request_page(agent_friendly, payment, path=path, method="POST")
    ).early_response
    assert response is not None
    assert (response.status, response.body) == (200, b'"result"')
    assert decode(response.headers["payment-response"]) == RECEIPT
    assert response.headers["cache-control"] == "no-store"
    assert len(calls) == 1


async def test_failed_tool_call_is_not_charged(facilitator: Facilitator) -> None:
    agent_friendly = create_middleware(routes={})
    schema = {"type": "object", "required": ["id"]}
    definition = ToolDefinition("lookup", "Look up", price=0.02, schema=schema)
    agent_friendly.register_tool(definition, lambda *_: "result")
    path = "/agent/tools/lookup"
    response = (await request_page(agent_friendly, path=path, method="POST")).early_response
    assert response is not None
    terms = decode(response.headers["payment-required"])["accepts"][0]
    payment = {"x402Version": 2, "accepted": terms, "payload": {}}
    response = (
        await request_page(agent_friendly, payment, path=path, method="POST")
    ).early_response
    assert response is not None
    assert response.status == 400
    assert facilitator.endpoints == ["verify"]


async def test_tollbit_redirect() -> None:
    config = MonetizationConfig(
        enabled=True,
        tollbit_paywall_subdomain="tollbit.shop.example",
        routes={"/reports/**": X402RouteConfig("$0.01")},
    )
    agent_friendly = AgentFriendlyMiddleware(AgentFriendlyConfig(monetization=config))
    response = (await request_page(agent_friendly, path="/reports/a?page=2")).early_response
    assert response is not None
    assert response.status == 302
    assert response.headers["location"] == "https://tollbit.shop.example/reports/a?page=2"


@pytest.mark.parametrize(
    ("price", "units"),
    [
        ("$0.001", 1000),
        (0.001, 1000),
        ("1", 1_000_000),
        ("$0.000001", 1),
        (2, 2_000_000),
        (0.1, 100_000),
    ],
)
def test_parse_price(price: str | float, units: int) -> None:
    assert parse_price(price) == units
    assert units_to_usdc(units) == units / 1_000_000


@pytest.mark.parametrize(
    "price", ["", "free", "$0", -1, "0.0000001", "NaN", "Infinity", float("nan")]
)
def test_unusable_price(price: str | float) -> None:
    with pytest.raises(ValueError, match="Invalid price"):
        parse_price(price)


def test_first_matching_route_wins() -> None:
    special, general = X402RouteConfig(1), X402RouteConfig(2)
    routes = {"POST /a": special, "/a": general, "broken route here": special}
    assert find_matching_pricing("POST", "/a", routes) is special
    assert find_matching_pricing("GET", "/a", routes) is general
    assert find_matching_pricing("GET", "/b", routes) is None
