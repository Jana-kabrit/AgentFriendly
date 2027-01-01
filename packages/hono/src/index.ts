/**
 * Hono adapter for the AgentFriendly SDK. Works on Node.js, Cloudflare Workers, Deno and Bun.
 */
export { createAgentFriendlyMiddleware, getAgentContext } from "./adapter.js";

export { AgentFriendlyMiddleware, issueDelegationToken, revokeSession } from "@agent-friendly/core";
export type {
  AgentFriendlyConfig,
  AgentContext,
  TrustTier,
  ToolDefinition,
} from "@agent-friendly/core";
