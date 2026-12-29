import { matchesAnyPattern } from "../access/path-patterns.js";

import type { AgentContext } from "../types/agent-context.js";
import type { MonetizationConfig, MonetizationNetwork, X402RouteConfig } from "../types/config.js";

/** Decimal places of USDC on every supported network. */
const USDC_DECIMALS = 6;

interface UsdcDeployment {
  /** CAIP-2 network identifier. */
  readonly network: string;
  readonly asset: string;
  /** Domain fields that a client needs to sign an EIP-3009 transfer. Empty on Solana. */
  readonly signingDomain: Readonly<Record<string, string>>;
}

/** The signing domain has to equal the token contract's own name, which differs per network. */
export const USDC_DEPLOYMENTS: Readonly<Record<MonetizationNetwork, UsdcDeployment>> = {
  "base-mainnet": {
    network: "eip155:8453",
    asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    signingDomain: { name: "USD Coin", version: "2" },
  },
  "base-sepolia": {
    network: "eip155:84532",
    asset: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
    signingDomain: { name: "USDC", version: "2" },
  },
  "solana-mainnet": {
    network: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",
    asset: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    signingDomain: {},
  },
};

/**
 * Convert a price such as "$0.001" or 0.001 to the token's smallest unit.
 * @throws If the price is not a positive number of at least one unit
 */
export function parsePrice(price: string | number): number {
  const units = Math.round(Number(String(price).replace("$", "")) * 10 ** USDC_DECIMALS);
  if (!Number.isSafeInteger(units) || units < 1) {
    throw new Error(
      `Invalid price ${JSON.stringify(price)}: use a positive amount such as "$0.001"`,
    );
  }
  return units;
}

/**
 * Find the price for a request. Route keys are a path pattern with an optional method,
 * such as "GET /api/reports/**". The first matching route wins.
 */
export function findMatchingPricing(
  method: string,
  path: string,
  routes: Readonly<Record<string, X402RouteConfig>>,
): X402RouteConfig | null {
  for (const [route, pricing] of Object.entries(routes)) {
    const [, routeMethod, pattern] = /^(?:([A-Z]+)\s+)?(\S+)$/.exec(route.trim()) ?? [];
    if (!pattern || (routeMethod && routeMethod !== method)) continue;
    if (matchesAnyPattern(path, [pattern])) return pricing;
  }
  return null;
}

/**
 * Whether a request is exempt from payment. An entry that starts with "/" is a path
 * pattern. Any other entry names a verified agent, by domain or by agent ID. The name an
 * unverified agent claims is ignored, because it would let anyone skip payment.
 */
export function isExemptFromPayment(
  context: AgentContext,
  exempt: MonetizationConfig["exempt"] = [],
): boolean {
  const pathPatterns = exempt.filter((entry) => entry.startsWith("/"));
  const agents = exempt.filter((entry) => !entry.startsWith("/"));
  const identity = context.verifiedIdentity;
  return (
    matchesAnyPattern(context.path, pathPatterns) ||
    (identity !== null &&
      (agents.includes(identity.operatorDomain) || agents.includes(identity.agentId)))
  );
}
