/**
 * @agent-friendly/express
 *
 * Express.js adapter for the @agentfriendly SDK.
 *
 * @example
 * ```typescript
 * import express from "express"
 * import { createAgentFriendlyMiddleware } from "@agent-friendly/express"
 *
 * const app = express()
 *
 * app.use(createAgentFriendlyMiddleware({
 *   detection: { proactiveMarkdown: "known" },
 *   content: { markdown: true },
 * }))
 * ```
 */
export { createAgentFriendlyMiddleware } from "./adapter.js";

export { getAgentContext, issueDelegationToken, revokeSession } from "@agent-friendly/core";
export type {
  AgentFriendlyConfig,
  AgentContext,
  TrustTier,
  ToolDefinition,
} from "@agent-friendly/core";
