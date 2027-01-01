"""
Client for an x402 facilitator: the service that checks a signed payment against the
blockchain and submits it.

Checking the fields of a payment locally proves nothing, because the client wrote them. Only
the facilitator can tell that the signature is valid, that the payer has the funds and that
the payment has not been used before.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import httpx

from ..config import FacilitatorConfig
from ..types import JsonObject

X402_VERSION = 2
_REQUEST_TIMEOUT_SECONDS = 15.0


@dataclass(frozen=True)
class VerifiedPayment:
    """A payment that passed verification. No money has moved until it is settled."""

    payload: JsonObject
    """What the client sent in the PAYMENT-SIGNATURE header."""

    requirements: JsonObject
    """What the server asked for."""


class X402Facilitator:
    def __init__(self, config: FacilitatorConfig) -> None:
        self._config = config
        self._supported_kinds: list[JsonObject] | None = None

    async def verify(self, payment: VerifiedPayment) -> str | None:
        """Check a payment without moving money. Returns the reason if it is not valid."""
        result = await self._post("verify", payment)
        return None if result.get("isValid") is True else result.get("invalidReason") or "invalid"

    async def settle(self, payment: VerifiedPayment) -> JsonObject:
        """Execute a verified payment."""
        return await self._post("settle", payment)

    async def required_extra(self, network: str) -> JsonObject:
        """
        Fields that the facilitator needs a client to know, such as the account that pays the
        transaction fee on Solana.
        """
        if self._supported_kinds is None:
            self._supported_kinds = (await self._request("supported"))["kinds"]
        for kind in self._supported_kinds:
            if (kind["x402Version"], kind["scheme"], kind["network"]) == (
                X402_VERSION,
                "exact",
                network,
            ):
                return kind.get("extra") or {}
        raise ValueError(f"The facilitator does not support {network}")

    async def _post(self, endpoint: str, payment: VerifiedPayment) -> JsonObject:
        return await self._request(
            endpoint,
            {
                "x402Version": X402_VERSION,
                "paymentPayload": payment.payload,
                "paymentRequirements": payment.requirements,
            },
        )

    async def _request(self, endpoint: str, body: JsonObject | None = None) -> JsonObject:
        url = f"{self._config.url.rstrip('/')}/{endpoint}"
        create_headers = self._config.create_headers
        headers = dict(await create_headers(endpoint)) if create_headers else {}
        async with httpx.AsyncClient(timeout=_REQUEST_TIMEOUT_SECONDS) as client:
            response = await client.request(
                "GET" if body is None else "POST", url, headers=headers, json=body
            )

        # Facilitators report a rejected payment with an error status and a normal body.
        result = _parse_json(response)
        is_result = isinstance(result, dict) and ("isValid" in result or "success" in result)
        if not response.is_success and not is_result:
            raise ValueError(f"{url} returned {response.status_code}")
        if not isinstance(result, dict):
            raise ValueError(f"{url} did not return a JSON object")
        return result


def _parse_json(response: httpx.Response) -> Any:
    try:
        return response.json()
    except ValueError:
        return None
