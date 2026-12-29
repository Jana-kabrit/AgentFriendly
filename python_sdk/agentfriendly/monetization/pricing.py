"""Layer 7 — Prices and the USDC deployments they are paid in."""

from __future__ import annotations

import re
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from decimal import Decimal, InvalidOperation
from typing import TYPE_CHECKING, Literal

from ..access.path_patterns import matches_any_pattern

if TYPE_CHECKING:
    from ..config import X402RouteConfig
    from ..types import AgentContext

MonetizationNetwork = Literal["base-mainnet", "base-sepolia", "solana-mainnet"]

_USDC_UNITS = 1_000_000
"""USDC has 6 decimal places on every supported network."""


@dataclass(frozen=True)
class UsdcDeployment:
    network: str
    """CAIP-2 network identifier."""

    asset: str
    """Token contract address."""

    signing_domain: dict[str, str] = field(default_factory=dict)
    """Domain fields that a client needs to sign an EIP-3009 transfer. Empty on Solana."""


# The signing domain has to equal the token contract's own name, which differs per network.
USDC_DEPLOYMENTS: dict[MonetizationNetwork, UsdcDeployment] = {
    "base-mainnet": UsdcDeployment(
        network="eip155:8453",
        asset="0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
        signing_domain={"name": "USD Coin", "version": "2"},
    ),
    "base-sepolia": UsdcDeployment(
        network="eip155:84532",
        asset="0x036CbD53842c5426634e7929541eC2318f3dCF7e",
        signing_domain={"name": "USDC", "version": "2"},
    ),
    "solana-mainnet": UsdcDeployment(
        network="solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",
        asset="EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    ),
}


def parse_price(price: str | float) -> int:
    """
    Convert a price such as ``"$0.001"`` or ``0.001`` to the token's smallest unit. Raises
    ``ValueError`` if it is not a positive number of at least one unit.
    """
    try:
        units = round(Decimal(str(price).replace("$", "")) * _USDC_UNITS)
    except (InvalidOperation, ValueError, OverflowError):
        units = 0
    if units < 1:
        raise ValueError(f'Invalid price {price!r}: use a positive amount such as "$0.001"')
    return units


def units_to_usdc(units: int | str) -> float:
    """Convert the token's smallest unit back to USDC."""
    return int(units) / _USDC_UNITS


def find_matching_pricing(
    method: str, path: str, routes: Mapping[str, X402RouteConfig]
) -> X402RouteConfig | None:
    """
    Find the price for a request. Route keys are a path pattern with an optional method,
    such as ``"GET /reports/**"``. The first matching route wins.
    """
    for route, pricing in routes.items():
        parts = re.fullmatch(r"(?:([A-Z]+)\s+)?(\S+)", route.strip())
        if parts is None:
            continue
        route_method, pattern = parts.groups()
        if route_method in (None, method) and matches_any_pattern(path, [pattern]):
            return pricing
    return None


def is_exempt_from_payment(context: AgentContext, exempt: Iterable[str]) -> bool:
    """
    Whether a request is exempt from payment, by path or by verified identity. The name an
    unverified agent claims is ignored, because it would let anyone skip payment.
    """
    entries = list(exempt)
    if matches_any_pattern(context.path, [entry for entry in entries if entry.startswith("/")]):
        return True
    identity = context.verified_identity
    return identity is not None and (
        identity.operator_domain in entries or identity.agent_id in entries
    )
