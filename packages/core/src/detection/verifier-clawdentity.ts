import { jwtVerify, createRemoteJWKSet } from "jose";

import type { SignatureVerificationResult } from "./verifier-web-bot-auth.js";
import type { JWTPayload } from "jose";

/**
 * Clawdentity Agent Identity Token (AIT) verifier.
 *
 * Off unless `detection.clawdentityRegistryUrl` is set. Whoever controls the registry can
 * vouch for any agent, so choosing one is a trust decision for the site owner.
 *
 * Agents present a registry-issued JWT: `Authorization: AgentToken <jwt>`. The registry's
 * keys are read from its JWKS endpoint.
 *
 * Reference: draft-ravikiran-clawdentity-protocol-00
 */

/** Claims the SDK reads from an Agent Identity Token. */
interface AgentIdentityClaims extends JWTPayload {
  operator?: string;
  operator_url?: string;
  scopes?: string[];
}

/** Key sets by registry URL. `jose` caches and rotates the keys inside each set. */
const keySets = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

function getKeySet(registryUrl: string): ReturnType<typeof createRemoteJWKSet> {
  const existing = keySets.get(registryUrl);
  if (existing) return existing;
  const keySet = createRemoteJWKSet(new URL("/.well-known/jwks.json", registryUrl));
  keySets.set(registryUrl, keySet);
  return keySet;
}

/** Verify an `Authorization: AgentToken <jwt>` header against a registry. Never throws. */
export async function verifyClawdentityToken(
  authorizationHeader: string | undefined,
  registryUrl: string,
): Promise<SignatureVerificationResult> {
  const token = /^AgentToken\s+(\S+)$/i.exec(authorizationHeader?.trim() ?? "")?.[1];
  if (!token) return { identity: null, errorReason: "no agent token in the Authorization header" };

  try {
    const { payload } = await jwtVerify<AgentIdentityClaims>(token, getKeySet(registryUrl), {
      issuer: registryUrl,
      requiredClaims: ["sub", "exp", "operator"],
      clockTolerance: 60,
    });
    return {
      identity: {
        method: "clawdentity",
        operatorDomain: hostnameOf(payload.operator_url) ?? String(payload.operator),
        agentId: String(payload.sub),
        scopes: payload.scopes ?? [],
        aitClaims: payload,
      },
      errorReason: null,
    };
  } catch (error) {
    return { identity: null, errorReason: error instanceof Error ? error.message : String(error) };
  }
}

function hostnameOf(url: string | undefined): string | null {
  return url && URL.canParse(url) ? new URL(url).hostname : null;
}
