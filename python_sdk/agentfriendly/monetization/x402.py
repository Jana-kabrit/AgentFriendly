"""
The resource-server side of x402 version 2 over HTTP:

1. a request without payment gets 402 and the price in the PAYMENT-REQUIRED header
2. the agent signs a USDC transfer and retries with a PAYMENT-SIGNATURE header
3. the facilitator verifies the payment, and the request goes on to the route handler
4. once the handler has succeeded, the payment is settled and the receipt is returned in the
   PAYMENT-RESPONSE header

An agent is therefore never charged for a request that failed, and never receives content for
a payment that did not settle.

Reference: https://github.com/x402-foundation/x402/tree/main/specs
"""

from __future__ import annotations

import base64
import json
import logging
from dataclasses import dataclass
from decimal import Decimal
from typing import Any
from urllib.parse import urlsplit

from ..config import MonetizationConfig, X402RouteConfig
from ..types import AgentContext, EarlyResponse, JsonObject
from .facilitator import X402_VERSION, VerifiedPayment, X402Facilitator
from .pricing import (
    USDC_DEPLOYMENTS,
    find_matching_pricing,
    is_exempt_from_payment,
    parse_price,
    units_to_usdc,
)

logger = logging.getLogger("agentfriendly")

_MAX_TIMEOUT_SECONDS = 120
"""How long a signed payment stays valid, which bounds the time a handler may take."""


@dataclass(frozen=True)
class PaymentRefusal:
    """The request has to be paid for first."""

    response: EarlyResponse
    amount_usdc: float


@dataclass(frozen=True)
class SettlementResult:
    """The outcome of a payment: receipt headers, or the response to send instead."""

    receipt_headers: dict[str, str]
    refusal: EarlyResponse | None = None


class X402PaymentGate:
    def __init__(self, config: MonetizationConfig) -> None:
        self._config = config
        self._facilitator = X402Facilitator(config.facilitator) if config.facilitator else None

    async def check(
        self, context: AgentContext, url: str, tool_pricing: X402RouteConfig | None = None
    ) -> VerifiedPayment | PaymentRefusal | None:
        """
        Decide whether a request may proceed: None if it is free, the payment if it is paid
        for, or the refusal to send.

        :param url: Absolute URL of the requested resource
        :param tool_pricing: Price of the tool being called, used when no route price applies
        """
        config = self._config
        if not config.enabled or not context.is_agent:
            return None
        if is_exempt_from_payment(context, config.exempt):
            return None
        price = find_matching_pricing(context.method, context.path, config.routes) or tool_pricing
        if price is None:
            return None

        amount_usdc = units_to_usdc(parse_price(price.price))
        if config.tollbit_paywall_subdomain is not None:
            redirect = _tollbit_redirect(url, config.tollbit_paywall_subdomain)
            return PaymentRefusal(redirect, amount_usdc)
        try:
            outcome = await self._check_payment(context, url, price)
        except Exception:
            logger.exception("Payment could not be verified")
            outcome = _service_unavailable()
        if isinstance(outcome, EarlyResponse):
            return PaymentRefusal(outcome, amount_usdc)
        return outcome

    async def _check_payment(
        self, context: AgentContext, url: str, price: X402RouteConfig
    ) -> VerifiedPayment | EarlyResponse:
        requirements = await self._build_requirements(price)

        def refuse(status: int, reason: str) -> EarlyResponse:
            return _payment_required(status, reason, url, requirements, price.description)

        payment_header = context.headers.get("payment-signature")
        if not payment_header:
            return refuse(402, "PAYMENT-SIGNATURE header is required")
        payload = _decode_payload(payment_header)
        if payload is None:
            return refuse(400, "PAYMENT-SIGNATURE header is not a valid x402 v2 payload")
        if not _accepts_requirements(payload["accepted"], requirements):
            return refuse(402, "Payment does not match the requirements for this resource")

        payment = VerifiedPayment(payload, requirements)
        invalid_reason = await self._require_facilitator().verify(payment)
        return payment if invalid_reason is None else refuse(402, invalid_reason)

    async def settle(self, payment: VerifiedPayment, url: str) -> SettlementResult:
        """Execute a verified payment after the response has been produced."""
        try:
            settlement = await self._require_facilitator().settle(payment)
        except Exception:
            logger.exception("Payment could not be settled")
            return SettlementResult({}, _service_unavailable())

        receipt_headers = {"payment-response": _encode_base64_json(settlement)}
        if settlement.get("success") is True:
            return SettlementResult(receipt_headers)

        reason = settlement.get("errorReason") or "Payment settlement failed"
        refusal = _payment_required(402, reason, url, payment.requirements)
        refusal.headers.update(receipt_headers)
        return SettlementResult(receipt_headers, refusal)

    async def _build_requirements(self, price: X402RouteConfig) -> JsonObject:
        deployment = USDC_DEPLOYMENTS[price.network or self._config.network]
        extra: JsonObject = dict(deployment.signing_domain)
        if deployment.network.startswith("solana:"):
            extra = await self._require_facilitator().required_extra(deployment.network)
        return {
            "scheme": "exact",
            "network": deployment.network,
            "amount": str(parse_price(price.price)),
            "asset": deployment.asset,
            "payTo": price.to or self._config.wallet_address or "",
            "maxTimeoutSeconds": _MAX_TIMEOUT_SECONDS,
            "extra": extra,
        }

    def _require_facilitator(self) -> X402Facilitator:
        if self._facilitator is None:
            raise RuntimeError("monetization.facilitator is not configured")
        return self._facilitator


def _accepts_requirements(accepted: JsonObject, requirements: JsonObject) -> bool:
    """The client has to accept exactly what the server asks for."""
    has_equal_terms = all(
        accepted.get(name) == requirements[name] for name in ("scheme", "network", "amount")
    )
    # Hexadecimal addresses may be written with or without a mixed-case checksum.
    has_equal_addresses = all(
        str(accepted.get(name)).lower() == requirements[name].lower() for name in ("asset", "payTo")
    )
    return has_equal_terms and has_equal_addresses


def _decode_payload(header: str) -> JsonObject | None:
    try:
        decoded = json.loads(base64.b64decode(header))
    except (ValueError, RecursionError):
        return None
    is_payload = (
        isinstance(decoded, dict)
        and decoded.get("x402Version") == X402_VERSION
        and isinstance(decoded.get("accepted"), dict)
        and isinstance(decoded.get("payload"), dict)
    )
    return decoded if is_payload else None


def _encode_base64_json(value: Any) -> str:
    return base64.b64encode(json.dumps(value, ensure_ascii=False).encode()).decode()


def _payment_required(
    status: int,
    reason: str,
    url: str,
    requirements: JsonObject,
    description: str | None = None,
) -> EarlyResponse:
    """A 402 (or 400) response with the terms in the header and an explanation in the body."""
    terms = {
        "x402Version": X402_VERSION,
        "error": reason,
        "resource": {"url": url, **({"description": description} if description else {})},
        "accepts": [requirements],
    }
    lines = [
        "# Payment Required",
        "",
        reason,
        "",
        f"- **Price**: ${Decimal(requirements['amount']) / 1_000_000:f} USDC per request",
        f"- **Network**: {requirements['network']}",
        "- **Protocol**: [x402](https://x402.org) version 2",
        "",
        "The exact terms are in the PAYMENT-REQUIRED header. An x402 client pays automatically:",
        "it signs a transfer and repeats the request with a PAYMENT-SIGNATURE header.",
        *(["", description] if description else []),
        "",
    ]
    return EarlyResponse(
        status=status,
        headers={
            "content-type": "text/markdown; charset=utf-8",
            "cache-control": "no-store",
            "payment-required": _encode_base64_json(terms),
        },
        body="\n".join(lines).encode(),
    )


def _service_unavailable() -> EarlyResponse:
    return EarlyResponse(
        status=503,
        headers={
            "content-type": "text/markdown; charset=utf-8",
            "cache-control": "no-store",
            "retry-after": "30",
        },
        body=(
            b"# Payment Service Unavailable\n\n"
            b"The payment could not be confirmed. Repeat the request with the same payment: it "
            b"can only be charged once.\n"
        ),
    )


def _tollbit_redirect(url: str, paywall_subdomain: str) -> EarlyResponse:
    """Send the agent to the site's TollBit paywall, which takes over licensing and payment."""
    parts = urlsplit(url)
    location = parts._replace(scheme="https", netloc=paywall_subdomain, fragment="").geturl()
    return EarlyResponse(302, {"location": location, "cache-control": "no-store"}, b"")
