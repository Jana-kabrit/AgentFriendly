/**
 * Next.js adapter for the AgentFriendly SDK. Works with Next.js 14 to 16, in the Edge
 * Runtime and in Node.js.
 */
export { createAgentFriendlyMiddleware, withAgentFriendly } from "./adapter.js";

export {
  AgentFriendlyMiddleware,
  getAgentContext,
  issueDelegationToken,
  revokeSession,
} from "@agent-friendly/core";
export type {
  AgentFriendlyConfig,
  AgentContext,
  TrustTier,
  ToolDefinition,
} from "@agent-friendly/core";
