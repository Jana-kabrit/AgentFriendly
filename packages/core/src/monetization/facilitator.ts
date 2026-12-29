import type {
  PaymentPayload,
  PaymentRequirements,
  SettlementResponse,
  VerifiedPayment,
} from "./payment-types.js";
import type { FacilitatorConfig } from "../types/config.js";

/**
 * Client for an x402 facilitator: the service that checks a signed payment against the
 * blockchain and submits it.
 *
 * Checking the fields of a payment locally proves nothing, because the client wrote them.
 * Only the facilitator can tell that the signature is valid, that the payer has the funds
 * and that the payment has not been used before.
 */

const REQUEST_TIMEOUT_MS = 15_000;
const X402_VERSION = 2;

interface SupportedKind {
  readonly x402Version: number;
  readonly scheme: string;
  readonly network: string;
  readonly extra?: Readonly<Record<string, unknown>>;
}

export class X402Facilitator {
  private supportedKinds: Promise<readonly SupportedKind[]> | null = null;

  constructor(private readonly config: FacilitatorConfig) {}

  /** Check a payment without moving money. Returns the reason if it is not valid. */
  async verify({
    payload,
    requirements,
  }: VerifiedPayment): Promise<{ invalidReason: string | null }> {
    const result = await this.post<{ isValid: boolean; invalidReason?: string }>(
      "verify",
      payload,
      requirements,
    );
    return { invalidReason: result.isValid === true ? null : (result.invalidReason ?? "invalid") };
  }

  /** Execute a verified payment. */
  async settle({ payload, requirements }: VerifiedPayment): Promise<SettlementResponse> {
    return this.post<SettlementResponse>("settle", payload, requirements);
  }

  /**
   * Fields that the facilitator needs a client to know, such as the account that pays the
   * transaction fee on Solana.
   */
  async requiredExtra(network: string): Promise<Readonly<Record<string, unknown>>> {
    this.supportedKinds ??= this.fetchSupportedKinds().catch((error: unknown) => {
      this.supportedKinds = null; // Try again on the next request.
      throw error;
    });
    const kind = (await this.supportedKinds).find(
      (supported) =>
        supported.x402Version === X402_VERSION &&
        supported.scheme === "exact" &&
        supported.network === network,
    );
    if (!kind) throw new Error(`The facilitator does not support ${network}`);
    return kind.extra ?? {};
  }

  private async fetchSupportedKinds(): Promise<readonly SupportedKind[]> {
    const { kinds } = await this.request<{ kinds: SupportedKind[] }>("supported");
    return kinds;
  }

  private post<Result>(
    endpoint: "verify" | "settle",
    paymentPayload: PaymentPayload,
    paymentRequirements: PaymentRequirements,
  ): Promise<Result> {
    return this.request<Result>(
      endpoint,
      JSON.stringify({ x402Version: X402_VERSION, paymentPayload, paymentRequirements }),
    );
  }

  private async request<Result>(endpoint: string, body?: string): Promise<Result> {
    const url = `${this.config.url.replace(/\/$/, "")}/${endpoint}`;
    const response = await fetch(url, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        "Content-Type": "application/json",
        ...(await this.config.createHeaders?.(endpoint)),
      },
      ...(body === undefined ? {} : { body }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    // Facilitators report a rejected payment with an error status and a normal result body.
    const result = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    const isResult = result !== null && ("isValid" in result || "success" in result);
    if (!response.ok && !isResult) throw new Error(`${url} returned ${response.status}`);
    if (result === null) throw new Error(`${url} did not return JSON`);
    return result as Result;
  }
}
