# ADR-010: Payments Are Verified by a Facilitator and Settled Last

**Status**: Accepted. Amends [ADR-003](./ADR-003-x402-tollbit.md)  
**Date**: December 2026

## Context

ADR-003 assumed that a server can verify an x402 payment by itself, without a network call. That is wrong. A server can check that the fields of a payment have the right values, but the client wrote these fields. Whether the signature is valid, the payer has the money, and the payment has not been used before is on the blockchain. The first version accepted any JSON document with the right wallet and amount.

x402 version 2, released in December 2025, has different headers from version 1 and describes the role of a facilitator, which answers these questions and submits the payment.

## Options considered

**A: Verify on the blockchain ourselves.** Needs a node, code for each network, and money for transaction fees.

**B: Require a facilitator.** One HTTP request to verify, and one to settle. The site chooses the facilitator.

## Decision

**Option B**, with version 2 only. The order is: verify, run the route handler, settle, send. `monetization.facilitator` is required, and the SDK does not start without it.

TollBit stays, as a redirect to the site's TollBit host.

## Consequences

- An agent never pays for a request that failed, and never gets content for a payment that failed
- The response is held back until the payment is settled, so paid routes cannot stream
- Two requests to the facilitator add latency to paid requests. If it is unreachable, paid routes answer 503
- The facilitator at x402.org works on test networks only. For real payments, the site needs another one
- Agents that only speak version 1 cannot pay
