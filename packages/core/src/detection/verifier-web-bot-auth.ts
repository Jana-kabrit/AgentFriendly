import { HTTP_MESSAGE_SIGNATURES_DIRECTORY, verify } from "web-bot-auth";

import { findVerifier } from "./signature-directory.js";

import type { VerifiedIdentity } from "../types/agent-context.js";
import type { AgentRequest } from "../types/agent-request.js";

/**
 * Web Bot Auth: verifies HTTP Message Signatures (RFC 9421) from AI agents, following
 * draft-ietf-webbotauth-httpsig-protocol. The parsing and cryptography come from
 * Cloudflare's reference implementation, `web-bot-auth`.
 *
 * A valid signature proves that the request was signed by whoever controls the key
 * directory named in its Signature-Agent header. It does not prove that this party is
 * honest: anyone can publish a directory. The SDK therefore only accepts directories the
 * site owner trusts, which also means that a request can never make the server fetch an
 * arbitrary URL.
 */

/** Hosts of operators known to sign agent traffic. Extended by `detection.trustedSignatureAgents`. */
export const DEFAULT_TRUSTED_SIGNATURE_AGENTS: readonly string[] = [
  "chatgpt.com", // ChatGPT agent
  "agent.bot.goog", // Google-Agent
];

const CLOCK_SKEW_SECONDS = 60;

/** Result of verifying a signed request. */
export interface SignatureVerificationResult {
  readonly identity: VerifiedIdentity | null;
  /** Why verification failed, or null if it succeeded. */
  readonly errorReason: string | null;
}

/**
 * The key directory for a signature agent, which is either a host name or an https URL.
 * A host, or a URL without a path, uses the well-known location.
 */
function toDirectoryUrl(signatureAgent: string): string {
  const url = new URL(
    signatureAgent.includes("://") ? signatureAgent : `https://${signatureAgent}`,
  );
  if (url.pathname === "/") url.pathname = HTTP_MESSAGE_SIGNATURES_DIRECTORY;
  url.search = "";
  url.hash = "";
  return url.href;
}

/**
 * Verify the Web Bot Auth signature on a request. Never throws.
 *
 * @param request - `url` has to start with the site's own origin, not with the host that the
 * client names. Otherwise a request that was signed for another site is accepted here.
 */
export async function verifyWebBotAuth(
  request: Pick<AgentRequest, "method" | "url" | "headers">,
  trustedSignatureAgents: readonly string[] = DEFAULT_TRUSTED_SIGNATURE_AGENTS,
): Promise<SignatureVerificationResult> {
  const trustedDirectories = new Set(trustedSignatureAgents.map(toDirectoryUrl));

  try {
    const signature = await verify(
      {
        kind: "request",
        method: request.method,
        targetUri: request.url,
        fields: Object.entries(request.headers).map(([name, value]) => ({ name, value })),
      },
      {
        clockSkew: CLOCK_SKEW_SECONDS,
        resolver: async ({ keyid, signatureAgent }) => {
          if (!signatureAgent) throw new Error("the Signature-Agent header is missing");
          const directoryUrl = toDirectoryUrl(signatureAgent.uri);
          if (!trustedDirectories.has(directoryUrl)) {
            throw new Error(`${directoryUrl} is not a trusted signature agent`);
          }
          return findVerifier(directoryUrl, keyid);
        },
      },
    );

    // The resolver has already rejected signatures without a signature agent.
    const directoryUrl = toDirectoryUrl(signature.signatureAgent?.uri ?? "");
    return {
      identity: {
        method: "rfc9421",
        operatorDomain: new URL(directoryUrl).hostname,
        agentId: directoryUrl,
        scopes: [],
      },
      errorReason: null,
    };
  } catch (error) {
    return { identity: null, errorReason: describeError(error) };
  }
}

/** The library wraps the resolver's error; the cause is the useful part. */
function describeError(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  return error.cause instanceof Error ? `${error.message}: ${error.cause.message}` : error.message;
}
