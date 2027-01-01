# ADR-009: Verified Means Signed by an Operator the Site Trusts

**Status**: Accepted. Amends [ADR-005](./ADR-005-rfc9421-identity.md)  
**Date**: December 2026

## Context

ADR-005 chose RFC 9421 signatures. The implementation had three problems:

- It never verified a signature successfully, because it did not build the signed text as the RFC says
- It fetched the public key from an address in the request, so anyone could make the server send requests to internal addresses
- It would have accepted every signature that is valid. But a signature only proves who holds a key, and everyone can create one

Meanwhile, the IETF's Web Bot Auth working group has defined how agents sign, and Cloudflare maintains a reference library.

## Options considered

**A: Accept every valid signature.** Simple, but `verified-agent` would mean nothing, although access rules and exemptions from payment depend on it.

**B: Accept operators on a list.** The site owner decides, and only addresses on the list are ever fetched.

**C: Ask a central registry.** Less work for site owners, but there is no registry that everyone accepts.

## Decision

**Option B.** `detection.trustedSignatureAgents` lists host names or key directories. The default has the operators that are known to sign: `chatgpt.com` and `agent.bot.goog`. Signatures are verified with `web-bot-auth` in TypeScript and `http-message-signatures` in Python, not with code of our own.

A signature has to be made for the address in `discovery.siteUrl`. The host in the request is no proof, because the client chooses it: a site that an agent has visited could repeat the signed request here. Without `siteUrl`, no agent is verified.

## Consequences

- A new operator that signs has to be added to the configuration, or to the default list in a release
- Site owners have to configure the address of their site to recognize verified agents
- A request can no longer choose which address the server fetches
- Keys are cached per directory for an hour. If the directory is unreachable, the cached keys stay valid: an outage is not a revocation
- Clawdentity tokens are only accepted if the site configures a registry
