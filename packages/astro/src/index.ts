/**
 * Astro adapter for the AgentFriendly SDK: a middleware factory for `src/middleware.ts`,
 * and an integration for `astro.config.mjs` as the default export.
 */
export { createAgentFriendlyMiddleware } from "./middleware.js";
export { agentFriendlyIntegration, agentFriendlyIntegration as default } from "./integration.js";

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
