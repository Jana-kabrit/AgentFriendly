export {
  generateAgentJson,
  generateAgentToolsJson,
  generateLlmsTxt,
  generateWebagentsMd,
} from "./generators.js";
export { serveDiscoveryFile } from "./router.js";

export type { AgentJsonOptions, LinkedDiscoveryFile, SiteDescription } from "./generators.js";
