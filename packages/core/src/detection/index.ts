export { runDetectionPipeline } from "./pipeline.js";
export { analyzeAcceptHeader, parseAcceptHeader } from "./signal-accept-header.js";
export { checkUaDatabase } from "./signal-ua-database.js";
export { runHeaderHeuristics } from "./signal-header-heuristics.js";
export { DEFAULT_TRUSTED_SIGNATURE_AGENTS, verifyWebBotAuth } from "./verifier-web-bot-auth.js";
export { verifyClawdentityToken } from "./verifier-clawdentity.js";

export type { AcceptHeaderResult } from "./signal-accept-header.js";
export type { UaDatabaseResult } from "./signal-ua-database.js";
export type { HeaderHeuristicsResult } from "./signal-header-heuristics.js";
export type { SignatureVerificationResult } from "./verifier-web-bot-auth.js";
