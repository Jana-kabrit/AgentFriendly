import { createServer } from "node:http";

import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AgentFriendlyMiddleware } from "../../src/middleware.js";
import { agentRequest } from "../support.js";

import type { KeyLike } from "jose";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";

let server: Server;
let registryUrl: string;
let registryKey: KeyLike;

beforeAll(async () => {
  const { privateKey, publicKey } = await generateKeyPair("EdDSA", { crv: "Ed25519" });
  registryKey = privateKey;
  const keySet = { keys: [{ ...(await exportJWK(publicKey)), alg: "EdDSA" }] };
  server = createServer((_request, response) => {
    response.setHeader("content-type", "application/json").end(JSON.stringify(keySet));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  registryUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => server.close());

function createToken(issuer: string, key: KeyLike = registryKey): Promise<string> {
  return new SignJWT({ operator: "Example", operator_url: "https://agents.example" })
    .setProtectedHeader({ alg: "EdDSA" })
    .setIssuer(issuer)
    .setSubject("did:example:agent")
    .setExpirationTime("5m")
    .sign(key);
}

async function resolveTier(token: string, clawdentityRegistryUrl?: string): Promise<string> {
  const sdk = new AgentFriendlyMiddleware(
    clawdentityRegistryUrl ? { detection: { clawdentityRegistryUrl } } : {},
  );
  const headers = { authorization: `AgentToken ${token}` };
  return (await sdk.process(agentRequest("/", { headers }))).context.tier;
}

describe("Clawdentity tokens", () => {
  it("are ignored unless the site owner has chosen a registry", async () => {
    expect(await resolveTier(await createToken(registryUrl))).toBe("known-agent");
  });

  it("verify an agent when the chosen registry issued them", async () => {
    expect(await resolveTier(await createToken(registryUrl), registryUrl)).toBe("verified-agent");
  });

  it("are rejected from another issuer or with another key", async () => {
    const { privateKey: otherKey } = await generateKeyPair("EdDSA", { crv: "Ed25519" });
    const otherIssuer = await createToken("https://attacker.example");
    expect(await resolveTier(otherIssuer, registryUrl)).toBe("known-agent");
    expect(await resolveTier(await createToken(registryUrl, otherKey), registryUrl)).toBe(
      "known-agent",
    );
    expect(await resolveTier("not-a-token", registryUrl)).toBe("known-agent");
  });
});
