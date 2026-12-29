/**
 * x402 protocol types, version 2.
 * Reference: https://github.com/x402-foundation/x402/blob/main/specs/x402-specification-v2.md
 */

/** One way to pay for a resource. */
export interface PaymentRequirements {
  readonly scheme: "exact";
  /** CAIP-2 network identifier, e.g. "eip155:8453". */
  readonly network: string;
  /** Amount in the token's smallest unit. */
  readonly amount: string;
  /** Token contract address. */
  readonly asset: string;
  /** Wallet that receives the payment. */
  readonly payTo: string;
  readonly maxTimeoutSeconds: number;
  readonly extra: Readonly<Record<string, unknown>>;
}

/** What a client sends in the PAYMENT-SIGNATURE header, after base64 and JSON decoding. */
export interface PaymentPayload {
  readonly x402Version: number;
  readonly accepted: Partial<PaymentRequirements>;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly [field: string]: unknown;
}

/** The facilitator's answer to a settlement, sent on in the PAYMENT-RESPONSE header. */
export interface SettlementResponse {
  readonly success: boolean;
  readonly transaction: string;
  readonly network: string;
  readonly payer?: string;
  readonly errorReason?: string;
}

/** A payment that passed verification. No money has moved until it is settled. */
export interface VerifiedPayment {
  readonly payload: PaymentPayload;
  readonly requirements: PaymentRequirements;
}
