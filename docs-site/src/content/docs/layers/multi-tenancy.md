---
title: "Layer 8: Multi-tenancy"
description: Tokens that let an agent act for one of your users.
---

A user of your application wants an assistant to work with their data. Your application has to know whose data that is, and what the assistant may do with it. A delegation token answers both.

## 1. Enable tokens

```typescript
createAgentFriendlyMiddleware({
  multiTenancy: {
    enabled: true,
    tokenSecret: process.env["AGENT_TOKEN_SECRET"] ?? "",
  },
});
```

The secret signs the tokens. It has to be at least 32 bytes long, which `openssl rand -base64 32` gives you.

## 2. Issue a token when the user agrees

```typescript
import { issueDelegationToken } from "@agent-friendly/core";

app.post("/connect-agent", async (request, response) => {
  const { token, sessionId, expiresAt } = await issueDelegationToken(
    request.user.id,
    request.user.organizationId,
    ["orders:read", "reveal:email"],
    { enabled: true, tokenSecret: process.env["AGENT_TOKEN_SECRET"] ?? "" },
  );
  await database.agentSessions.insert({ sessionId, userId: request.user.id, expiresAt });
  response.json({ token });
});
```

The user gives the token to their agent. How your page asks for consent is up to you.

## 3. Use it in your code

The agent sends the token with every request, as `X-Agent-Session: <token>` or `Authorization: Bearer <token>`. The middleware validates it, and your code finds out for whom the agent acts:

```typescript
import { getAgentContext } from "@agent-friendly/core";

app.get("/api/orders", async (_request, response) => {
  const tenantContext = getAgentContext()?.tenantContext;
  if (!tenantContext?.grantedScopes.includes("orders:read")) {
    response.status(403).json({ error: "Needs the scope orders:read" });
    return;
  }
  response.json(await database.orders.findByUser(tenantContext.userId));
});
```

Scopes are names that you choose. The middleware itself only knows `reveal:<name>`, which [lifts masking](/layers/privacy#reveal-data-to-an-agent-of-the-user) for one kind of data. All others are for your code to check.

A valid token makes the client a `known-agent`, even if it looks like a browser. An invalid one changes nothing: the request continues without a user.

## 4. Revoke it

```typescript
import { revokeSession } from "@agent-friendly/core";

revokeSession(sessionId);
```

:::caution
Revocations are kept in the memory of the process. Store them in your database, and load them with `loadCrl` when the application starts. In Python, call `revoke_session` for each one. With several instances, tell all of them. Because of this gap, keep the lifetime of tokens short.
:::

## The token

A JSON Web Token, signed with HS256. Both SDKs accept each other's tokens if they share the secret.

| Claim        | Meaning                                 |
| ------------ | --------------------------------------- |
| `uid`        | The user                                |
| `tid`        | The tenant, such as an organization     |
| `sid`, `jti` | The session, for revoking it            |
| `scopes`     | What the user allowed                   |
| `iat`, `exp` | When it was issued, and when it expires |

The exchange is inspired by OAuth 2.0 Token Exchange (RFC 8693), but does not implement its endpoint.

## Options

| Option              | Default | Description                                   |
| ------------------- | ------- | --------------------------------------------- |
| `enabled`           | `false` | Whether to accept tokens                      |
| `tokenSecret`       |         | Signs the tokens. Required, at least 32 bytes |
| `sessionTtlSeconds` | `3600`  | Lifetime of a token                           |
