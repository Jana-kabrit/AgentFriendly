---
title: "Layer 7: Monetization"
description: Charge agents per request in USDC, with x402.
---

[x402](https://x402.org) gives the HTTP status `402 Payment Required` a protocol: the server names a price, the agent signs a payment in the stablecoin USDC, and repeats the request. No account, no contract, no human. People never see any of this.

## Charge for routes

```typescript
createAgentFriendlyMiddleware({
  monetization: {
    enabled: true,
    walletAddress: "0x209693Bc6afc0C5328bA36FaF03C514EF312287C",
    network: "base-sepolia",
    facilitator: { url: "https://x402.org/facilitator" },
    routes: {
      "GET /reports/**": { price: "$0.01", description: "Market report" },
      "/search": { price: "$0.001" },
    },
  },
});
```

A route is a path pattern with an optional method. The first one that matches sets the price. A [tool](/layers/tools) can have a price of its own: `pricing: { model: "per-request", amount: 0.01 }`.

Start on the test network `base-sepolia`, with test money. For real payments, change `network` to `base-mainnet` or `solana-mainnet`, and choose a facilitator that supports it.

## The facilitator

Your server cannot tell by itself whether a payment is good: whether the signature is valid, the payer has the money, and the payment has not been used before. A facilitator does this for you, and submits the payment to the blockchain. The one at `x402.org` is free and for test networks only. For production, choose one from the [x402 ecosystem](https://www.x402.org/ecosystem). If it needs an API key:

```typescript
createAgentFriendlyMiddleware({
  monetization: {
    enabled: true,
    walletAddress: "0x209693Bc6afc0C5328bA36FaF03C514EF312287C",
    facilitator: {
      url: "https://facilitator.example",
      createHeaders: () => ({ Authorization: `Bearer ${process.env["FACILITATOR_KEY"]}` }),
    },
    routes: { "/reports/**": { price: "$0.01" } },
  },
});
```

Without a facilitator, the middleware refuses to start. An unverified payment is worth nothing.

## What happens to a request

1. The agent requests `/reports/2026`. It gets `402` with the terms in the `PAYMENT-REQUIRED` header, and an explanation in markdown.
2. The agent signs a payment for these terms and repeats the request with a `PAYMENT-SIGNATURE` header.
3. The facilitator verifies the payment. If it is not valid, the agent gets `402` with the reason.
4. Your route handler runs.
5. If the response is successful, the payment is settled, and the agent gets the content with a receipt in the `PAYMENT-RESPONSE` header.

An agent never pays for a request that failed, and never gets content for a payment that did not go through. If the facilitator is down, the agent gets `503` and may repeat the request with the same payment.

A signed payment is valid for two minutes, so a paid route has to answer within that time.

## Exceptions

```typescript
createAgentFriendlyMiddleware({
  monetization: {
    enabled: true,
    walletAddress: "0x209693Bc6afc0C5328bA36FaF03C514EF312287C",
    facilitator: { url: "https://x402.org/facilitator" },
    network: "base-sepolia",
    routes: { "/reports/**": { price: "$0.01" } },
    exempt: ["/reports/sample", "chatgpt.com"],
  },
});
```

An entry that starts with `/` is a path pattern. Any other entry is the domain of a [verified agent](/layers/detection#verified-agents). The name in a User-Agent does not count, or everyone would use it to read for free.

## TollBit

If you have a contract with [TollBit](https://tollbit.com), set `tollbit: { paywallSubdomain: "tollbit.example.com" }`. Agents are then redirected to the same path on that host, and TollBit handles the payment. You need neither a wallet nor a facilitator.

## Options

| Option          | Default          | Description                                                                |
| --------------- | ---------------- | -------------------------------------------------------------------------- |
| `enabled`       | `false`          | Whether agents have to pay                                                 |
| `walletAddress` |                  | Wallet that receives the payments. Required for x402                       |
| `facilitator`   |                  | `url` and optional `createHeaders`. Required for x402                      |
| `network`       | `"base-mainnet"` | `"base-mainnet"`, `"base-sepolia"` or `"solana-mainnet"`                   |
| `routes`        | `{}`             | `price`, and optionally `description`, `network` and `to` (another wallet) |
| `exempt`        | `[]`             | Paths and verified agents that do not pay                                  |
| `tollbit`       |                  | `paywallSubdomain`. In Python: `tollbit_paywall_subdomain`                 |
