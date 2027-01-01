import { X402Facilitator } from "./facilitator.js";
import {
  findMatchingPricing,
  isExemptFromPayment,
  parsePrice,
  USDC_DEPLOYMENTS,
} from "./pricing.js";

import type {
  PaymentPayload,
  PaymentRequirements,
  SettlementResponse,
  VerifiedPayment,
} from "./payment-types.js";
import type { AgentContext } from "../types/agent-context.js";
import type { HandledResponse } from "../types/agent-response.js";
import type { MonetizationConfig, X402RouteConfig } from "../types/config.js";

/**
 * Layer 7 — x402 Payments
 *
 * Implements the resource-server side of x402 v2 over HTTP:
 *
 * 1. a request without payment gets 402 and the price in the PAYMENT-REQUIRED header
 * 2. the agent signs a USDC transfer and retries with a PAYMENT-SIGNATURE header
 * 3. the facilitator verifies the payment, and the request goes on to the route handler
 * 4. once the handler has succeeded, the payment is settled and the receipt is returned in
 *    the PAYMENT-RESPONSE header
 *
 * An agent is therefore never charged for a request that failed, and never receives
 * content for a payment that did not settle.
 *
 * Reference: https://github.com/x402-foundation/x402/tree/main/specs
 */

const X402_VERSION = 2;
/** How long a signed payment stays valid, which bounds the time a handler may take. */
const MAX_TIMEOUT_SECONDS = 120;

/** What the payment layer decided about a request. */
export type PaymentDecision =
  | { readonly outcome: "not-required" }
  | {
      readonly outcome: "refused";
      readonly response: HandledResponse;
      readonly price: X402RouteConfig;
    }
  | { readonly outcome: "verified"; readonly payment: VerifiedPayment };

/** A settled payment, or the response to send instead of the content. */
export type SettlementResult =
  | { readonly settled: true; readonly receiptHeaders: Readonly<Record<string, string>> }
  | { readonly settled: false; readonly response: HandledResponse };

export class X402PaymentGate {
  private readonly facilitator: X402Facilitator | null;

  constructor(private readonly config: MonetizationConfig) {
    this.facilitator = config.facilitator ? new X402Facilitator(config.facilitator) : null;
  }

  /**
   * Decide whether a request may proceed.
   *
   * @param url - Absolute URL of the requested resource
   * @param toolPricing - Price of the tool being called, used when no route price applies
   */
  async check(
    context: AgentContext,
    url: string,
    toolPricing: X402RouteConfig | null = null,
  ): Promise<PaymentDecision> {
    if (!this.config.enabled || !context.isAgent) return { outcome: "not-required" };
    if (isExemptFromPayment(context, this.config.exempt)) return { outcome: "not-required" };

    const price =
      findMatchingPricing(context.method, context.path, this.config.routes ?? {}) ?? toolPricing;
    if (!price) return { outcome: "not-required" };

    const { tollbit } = this.config;
    if (tollbit) {
      return {
        outcome: "refused",
        response: tollbitRedirect(url, tollbit.paywallSubdomain),
        price,
      };
    }

    try {
      return await this.checkPayment(context, url, price);
    } catch (error) {
      console.error("[@agent-friendly/core] Payment could not be verified:", error);
      return { outcome: "refused", response: serviceUnavailable(), price };
    }
  }

  private async checkPayment(
    context: AgentContext,
    url: string,
    price: X402RouteConfig,
  ): Promise<PaymentDecision> {
    const requirements = await this.buildRequirements(price);
    const refuse = (status: 400 | 402, reason: string): PaymentDecision => ({
      outcome: "refused",
      response: paymentRequired({ status, reason, url, price, requirements }),
      price,
    });

    const paymentHeader = context.headers["payment-signature"];
    if (!paymentHeader) return refuse(402, "PAYMENT-SIGNATURE header is required");

    const payload = decodePayload(paymentHeader);
    if (!payload) return refuse(400, "PAYMENT-SIGNATURE header is not a valid x402 v2 payload");
    if (!acceptsRequirements(payload, requirements)) {
      return refuse(402, "Payment does not match the requirements for this resource");
    }

    const payment: VerifiedPayment = { payload, requirements };
    const { invalidReason } = await this.requireFacilitator().verify(payment);
    return invalidReason === null ? { outcome: "verified", payment } : refuse(402, invalidReason);
  }

  /** Execute a verified payment after the response has been produced. */
  async settle(payment: VerifiedPayment, url: string): Promise<SettlementResult> {
    const { requirements } = payment;
    let settlement: SettlementResponse;
    try {
      settlement = await this.requireFacilitator().settle(payment);
    } catch (error) {
      console.error("[@agent-friendly/core] Payment could not be settled:", error);
      return { settled: false, response: serviceUnavailable() };
    }

    const receiptHeaders = { "PAYMENT-RESPONSE": encodeBase64Json(settlement) };
    if (settlement.success === true) return { settled: true, receiptHeaders };

    const response = paymentRequired({
      status: 402,
      reason: settlement.errorReason ?? "Payment settlement failed",
      url,
      requirements,
    });
    return {
      settled: false,
      response: { ...response, headers: { ...response.headers, ...receiptHeaders } },
    };
  }

  private async buildRequirements(price: X402RouteConfig): Promise<PaymentRequirements> {
    const networkName = price.network ?? this.config.network ?? "base-mainnet";
    const deployment = USDC_DEPLOYMENTS[networkName];
    const isSolana = deployment.network.startsWith("solana:");
    return {
      scheme: "exact",
      network: deployment.network,
      amount: String(parsePrice(price.price)),
      asset: deployment.asset,
      payTo: price.to ?? this.config.walletAddress ?? "",
      maxTimeoutSeconds: MAX_TIMEOUT_SECONDS,
      extra: isSolana
        ? await this.requireFacilitator().requiredExtra(deployment.network)
        : deployment.signingDomain,
    };
  }

  private requireFacilitator(): X402Facilitator {
    if (!this.facilitator) throw new Error("monetization.facilitator is not configured");
    return this.facilitator;
  }
}

/** The client has to accept exactly what the server asks for. */
function acceptsRequirements(payload: PaymentPayload, requirements: PaymentRequirements): boolean {
  const { accepted } = payload;
  const isSameAddress = (first: unknown, second: string): boolean =>
    String(first).toLowerCase() === second.toLowerCase();
  return (
    accepted.scheme === requirements.scheme &&
    accepted.network === requirements.network &&
    accepted.amount === requirements.amount &&
    isSameAddress(accepted.asset, requirements.asset) &&
    isSameAddress(accepted.payTo, requirements.payTo)
  );
}

function decodePayload(header: string): PaymentPayload | null {
  try {
    const bytes = Uint8Array.from(atob(header), (character) => character.charCodeAt(0));
    const decoded = JSON.parse(new TextDecoder().decode(bytes)) as PaymentPayload | null;
    const isPayload =
      decoded?.x402Version === X402_VERSION &&
      typeof decoded.accepted === "object" &&
      decoded.accepted !== null &&
      typeof decoded.payload === "object" &&
      decoded.payload !== null;
    return isPayload ? decoded : null;
  } catch {
    return null;
  }
}

function encodeBase64Json(value: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  return btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""));
}

/** A 402 (or 400) response with the terms in the header and an explanation in the body. */
function paymentRequired(options: {
  readonly status: 400 | 402;
  readonly reason: string;
  readonly url: string;
  readonly price?: X402RouteConfig;
  readonly requirements: PaymentRequirements;
}): HandledResponse {
  const { status, reason, url, price, requirements } = options;
  const terms = {
    x402Version: X402_VERSION,
    error: reason,
    resource: { url, ...(price?.description ? { description: price.description } : {}) },
    accepts: [requirements],
  };
  const lines = [
    "# Payment Required",
    "",
    reason,
    "",
    `- **Price**: $${Number(requirements.amount) / 1_000_000} USDC per request`,
    `- **Network**: ${requirements.network}`,
    "- **Protocol**: [x402](https://x402.org) version 2",
    "",
    "The exact terms are in the PAYMENT-REQUIRED header. An x402 client pays automatically:",
    "it signs a transfer and repeats the request with a PAYMENT-SIGNATURE header.",
    ...(price?.description ? ["", price.description] : []),
    "",
  ];
  return {
    handled: true,
    status,
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Cache-Control": "no-store",
      "PAYMENT-REQUIRED": encodeBase64Json(terms),
    },
    body: lines.join("\n"),
    contentType: "text/markdown",
  };
}

function serviceUnavailable(): HandledResponse {
  return {
    handled: true,
    status: 503,
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Cache-Control": "no-store",
      "Retry-After": "30",
    },
    body: "# Payment Service Unavailable\n\nThe payment could not be confirmed. Repeat the request with the same payment: it can only be charged once.\n",
    contentType: "text/markdown",
  };
}

/** Send the agent to the site's TollBit paywall, which takes over licensing and payment. */
function tollbitRedirect(url: string, paywallSubdomain: string): HandledResponse {
  const { pathname, search } = new URL(url);
  return {
    handled: true,
    status: 302,
    headers: {
      Location: `https://${paywallSubdomain}${pathname}${search}`,
      "Cache-Control": "no-store",
    },
    body: null,
    contentType: "text/plain",
  };
}
