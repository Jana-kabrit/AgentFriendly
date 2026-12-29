import { verifierFromJWK } from "web-bot-auth/crypto";

import type { WebBotJsonWebKey, WebBotVerifier } from "web-bot-auth";

/**
 * Fetches and caches the public keys that agent operators publish for Web Bot Auth.
 *
 * The directory URL comes from a request header, so it is attacker-controlled. The caller
 * only passes URLs on trusted hosts; the limits below bound what even those can do.
 * See "Server-Side Request Forgery" and "Cache Behaviour" in
 * draft-ietf-webbotauth-httpsig-protocol.
 */

const FETCH_TIMEOUT_MS = 5000;
const MAX_DIRECTORY_LENGTH = 64_000;
const MAX_KEYS = 50;
const KEYS_TTL_MS = 60 * 60 * 1000;
/** After a failed fetch, wait this long before trying the same directory again. */
const FAILURE_TTL_MS = 60 * 1000;

interface CachedDirectory {
  /** Verifiers by key ID, or a promise while the fetch is running (shared by concurrent requests). */
  readonly verifiers: Promise<ReadonlyMap<string, WebBotVerifier>>;
  expiresAt: number;
}

/**
 * Keyed by directory URL and never by key ID alone: a key learned from one operator must
 * not verify a request that claims to come from another.
 */
const directories = new Map<string, CachedDirectory>();

/** Find the verifier for a key published at the given directory URL. */
export async function findVerifier(
  directoryUrl: string,
  keyId: string,
): Promise<WebBotVerifier | undefined> {
  const cached = directories.get(directoryUrl);
  if (cached && cached.expiresAt > Date.now()) return (await cached.verifiers).get(keyId);

  const entry: CachedDirectory = {
    verifiers: fetchDirectory(directoryUrl).catch(async (error: unknown) => {
      console.warn(`[@agent-friendly/core] Could not load signing keys: ${String(error)}`);
      entry.expiresAt = Date.now() + FAILURE_TTL_MS;
      // An outage is not a revocation, so previously loaded keys stay valid.
      return cached ? cached.verifiers : new Map<string, WebBotVerifier>();
    }),
    expiresAt: Date.now() + KEYS_TTL_MS,
  };
  directories.set(directoryUrl, entry);
  return (await entry.verifiers).get(keyId);
}

async function fetchDirectory(directoryUrl: string): Promise<ReadonlyMap<string, WebBotVerifier>> {
  const response = await fetch(directoryUrl, {
    headers: { Accept: "application/http-message-signatures-directory+json, application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (response.status !== 200) throw new Error(`${directoryUrl} returned ${response.status}`);

  const text = await response.text();
  if (text.length > MAX_DIRECTORY_LENGTH) throw new Error(`${directoryUrl} is too large`);

  const { keys } = JSON.parse(text) as { keys?: WebBotJsonWebKey[] };
  if (!Array.isArray(keys)) throw new Error(`${directoryUrl} is not a JSON Web Key Set`);

  const verifiers = new Map<string, WebBotVerifier>();
  for (const jsonWebKey of keys.slice(0, MAX_KEYS)) {
    try {
      // The verifier derives its ID from the key itself, so the directory's label is not trusted.
      const verifier = await verifierFromJWK(jsonWebKey);
      verifiers.set(verifier.keyid, verifier);
    } catch {
      // Unsupported key type: other keys in the directory may still be usable.
    }
  }
  return verifiers;
}

/**
 * Forget all cached directories.
 * @internal Only needed in tests.
 */
export function clearSignatureDirectories(): void {
  directories.clear();
}
