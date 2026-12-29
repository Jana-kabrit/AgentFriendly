---
"@agent-friendly/core": minor
---

Charge agents with x402 version 2, and only deliver what has been paid for.

The previous check looked at the fields of the payment, but never at its signature or at the blockchain. Anybody could write a valid payment by hand.

- A facilitator verifies each payment before your handler runs, and executes it after the handler has succeeded. An agent does not pay for a request that failed, and does not receive a page if the payment falls through
- The payment terms follow version 2 of the protocol, with the headers `PAYMENT-REQUIRED`, `PAYMENT-SIGNATURE` and `PAYMENT-RESPONSE`
- New option `monetization.facilitator`, required for x402
- Tools with `pricing` are charged per call
- `monetization.tollbit` redirects priced routes to your TollBit paywall
- `monetization.exempt` accepts path patterns, and the domain or ID of a verified agent. A claimed name is not enough
- Invalid prices are reported at startup, and paid content stays out of shared caches

**Migration:** choose a facilitator and set `monetization.facilitator.url`. Remove `monetization.fallback` and `tollbit.redirectBotTraffic`: setting `tollbit.paywallSubdomain` is enough. `checkMonetization`, `generate402Response` and `verifyPaymentProof` are replaced by the class `X402PaymentGate`.
