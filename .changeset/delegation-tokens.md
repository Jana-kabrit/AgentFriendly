---
"@agent-friendly/core": minor
---

Delegation tokens are checked strictly and count as evidence.

- The secret must be at least 32 bytes long. The SDK refuses to start with a shorter one, or without one if `multiTenancy` is enabled
- Only HS256 tokens with an expiry are accepted
- A client with a valid token has at least the tier `known-agent`, because a user has authorized it. Before, an unknown client could present a valid token and still be treated as a person
- The trace says why a token was rejected
- Tokens are interchangeable between the TypeScript and the Python SDK

**Migration:** use a secret of at least 32 bytes. Remove `multiTenancy.ormAdapter` and `multiTenancy.authorizationPagePath`, which never did anything.
