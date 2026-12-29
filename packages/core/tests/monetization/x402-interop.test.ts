/**
 * Interoperability with the official x402 packages: their client reads our terms and signs
 * a real EIP-712 payment, and their facilitator verifies it. Only the blockchain itself is
 * simulated, by a ledger with balances and used nonces.
 */
import { createServer } from "node:http";

import { x402Client, x402HTTPClient } from "@x402/core/client";
import { x402Facilitator } from "@x402/core/facilitator";
import { ExactEvmScheme as ClientScheme } from "@x402/evm/exact/client";
import { ExactEvmScheme as FacilitatorScheme } from "@x402/evm/exact/facilitator";
import { verifyTypedData } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { AgentFriendlyMiddleware } from "../../src/middleware.js";
import { agentRequest, htmlResponse } from "../support.js";

import type { PaymentPayload, PaymentRequirements } from "@x402/core/types";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";

const NETWORK = "eip155:8453";
const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const payer = privateKeyToAccount(generatePrivateKey());
const merchant = privateKeyToAccount(generatePrivateKey());
const sponsor = privateKeyToAccount(generatePrivateKey());

/** The state of the USDC contract that matters for these tests. */
const ledger = { payerBalance: 0n, transfers: 0, usedNonces: new Set<string>() };

function createFacilitator(): x402Facilitator {
  type Signer = ConstructorParameters<typeof FacilitatorScheme>[0];
  /** Reverts like the USDC contract does. Arguments: from, to, value, validAfter, validBefore, nonce. */
  const assertTransferable = (args: readonly unknown[] = []): void => {
    if (ledger.usedNonces.has(String(args[5]))) throw new Error("authorization is used");
    if (ledger.payerBalance < (args[2] as bigint)) throw new Error("amount exceeds balance");
  };
  const signer: Signer = {
    getAddresses: () => [sponsor.address],
    readContract: async ({ functionName, args }) => {
      if (functionName === "balanceOf") return ledger.payerBalance;
      if (functionName === "authorizationState") return ledger.usedNonces.has(String(args?.[1]));
      if (functionName === "transferWithAuthorization") return assertTransferable(args);
      throw new Error(`Unexpected contract call: ${functionName}`);
    },
    verifyTypedData: (parameters) =>
      verifyTypedData(parameters as unknown as Parameters<typeof verifyTypedData>[0]),
    writeContract: async ({ args }) => {
      assertTransferable(args);
      ledger.usedNonces.add(String(args[5]));
      ledger.payerBalance -= args[2] as bigint;
      ledger.transfers += 1;
      return `0x${"ab".repeat(32)}`;
    },
    sendTransaction: () => Promise.reject(new Error("not used")),
    waitForTransactionReceipt: async () => ({ status: "success" }),
    // USDC is a contract; the payer is an ordinary account.
    getCode: async ({ address }) => (address === USDC ? "0x6080" : undefined),
  };
  return new x402Facilitator().register(NETWORK, new FacilitatorScheme(signer));
}

let facilitatorServer: Server;
let sdk: AgentFriendlyMiddleware;

beforeAll(async () => {
  const facilitator = createFacilitator();
  facilitatorServer = createServer((request, response) => {
    void (async () => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk as Buffer);
      const { paymentPayload, paymentRequirements } = JSON.parse(
        Buffer.concat(chunks).toString(),
      ) as { paymentPayload: PaymentPayload; paymentRequirements: PaymentRequirements };
      const run = request.url === "/verify" ? "verify" : "settle";
      const result = await facilitator[run](paymentPayload, paymentRequirements);
      response.setHeader("content-type", "application/json").end(JSON.stringify(result));
    })();
  });
  await new Promise<void>((resolve) => facilitatorServer.listen(0, "127.0.0.1", resolve));
  const { port } = facilitatorServer.address() as AddressInfo;

  sdk = new AgentFriendlyMiddleware({
    monetization: {
      enabled: true,
      walletAddress: merchant.address,
      facilitator: { url: `http://127.0.0.1:${port}` },
      routes: { "/reports/**": { price: "$0.05" } },
    },
  });
});
afterAll(() => facilitatorServer.close());

beforeEach(() => {
  ledger.payerBalance = 1_000_000n;
  ledger.transfers = 0;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const respond = (): Response => htmlResponse("<html><body><h1>Report</h1></body></html>");
const client = new x402HTTPClient(new x402Client().register(NETWORK, new ClientScheme(payer)));

/** Let the official client turn our 402 response into payment headers. */
async function createPayment(path = "/reports/1"): Promise<Record<string, string>> {
  const challenge = await sdk.handle(agentRequest(path), respond);
  expect(challenge.status).toBe(402);
  const terms = client.getPaymentRequiredResponse((name) => challenge.headers.get(name));
  const headers = client.encodePaymentSignatureHeader(await client.createPaymentPayload(terms));
  return Object.fromEntries(
    Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]),
  );
}

const payFor = (headers: Record<string, string>, path = "/reports/1"): Promise<Response> =>
  sdk.handle(agentRequest(path, { headers }), respond);

describe("the official x402 client and facilitator", () => {
  it("complete a purchase", async () => {
    const response = await payFor(await createPayment());
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("# Report\n");
    expect(ledger).toMatchObject({ payerBalance: 950_000n, transfers: 1 });

    const receipt = client.getPaymentSettleResponse((name) => response.headers.get(name));
    expect(receipt).toMatchObject({ success: true, network: NETWORK });
  });

  it("refuse to use the same payment twice", async () => {
    const payment = await createPayment();
    expect((await payFor(payment)).status).toBe(200);
    expect((await payFor(payment)).status).toBe(402);
    expect(ledger.transfers).toBe(1);
  });

  it("deliver only once when the same payment arrives twice at the same time", async () => {
    const payment = await createPayment();
    const responses = await Promise.all([payFor(payment), payFor(payment)]);
    expect(responses.filter(({ status }) => status === 200)).toHaveLength(1);
    expect(ledger.transfers).toBe(1);
  });

  it("refuse a payment that was changed after signing", async () => {
    const payment = await createPayment();
    const payload = JSON.parse(atob(payment["payment-signature"] ?? "")) as {
      payload: { authorization: { from: string } };
    };
    payload.payload.authorization.from = sponsor.address;
    const response = await payFor({ "payment-signature": btoa(JSON.stringify(payload)) });
    expect(response.status).toBe(402);
    expect(ledger.transfers).toBe(0);
  });

  it("refuse a payer without funds", async () => {
    ledger.payerBalance = 100n;
    expect((await payFor(await createPayment())).status).toBe(402);
    expect(ledger.transfers).toBe(0);
  });
});
