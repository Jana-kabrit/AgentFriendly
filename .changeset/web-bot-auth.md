---
"@agent-friendly/core": minor
---

Verify the signatures that agents send today (Web Bot Auth, RFC 9421).

The previous verifier built the signed text differently from the standard, so it rejected every real signature. Verification now uses `web-bot-auth`, the reference implementation, and passes the official test vectors of the draft.

- A valid signature of ChatGPT agent or Google-Agent gives the tier `verified-agent`
- New option `discovery.siteUrl`: the public address of your site. A signature only counts if it was made for this address, so agents are not verified without it. Otherwise another site could repeat a signed request that it has received
- New option `detection.trustedSignatureAgents`: the operators whose signatures you accept. The server only ever contacts these hosts, so a request cannot make it fetch an arbitrary URL
- Key directories are cached, requested once at a time, and limited in size and duration
- Clawdentity tokens are only accepted if you name a registry in `detection.clawdentityRegistryUrl`. Any token of a hard-coded registry was trusted before

**Migration:** set `discovery.siteUrl`, and replace `verifyRfc9421Signature` with `verifyWebBotAuth`. To keep accepting Clawdentity tokens, set `detection.clawdentityRegistryUrl`.
