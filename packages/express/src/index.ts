/**
 * Express.js adapter for the AgentFriendly SDK. Works with Express 4 and 5.
 */
export { createAgentFriendlyMiddleware } from "./adapter.js";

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
