/** Everything that server code of a Nuxt application needs. */
export { createH3Middleware, getAgentContext } from "./server-middleware.js";

export { AgentFriendlyMiddleware, issueDelegationToken, revokeSession } from "@agent-friendly/core";
export type {
  AgentFriendlyConfig,
  AgentContext,
  TrustTier,
  ToolDefinition,
} from "@agent-friendly/core";
