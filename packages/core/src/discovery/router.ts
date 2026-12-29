import { normalizePath } from "../request.js";

import {
  generateAgentJson,
  generateAgentToolsJson,
  generateLlmsTxt,
  generateWebagentsMd,
} from "./generators.js";

import type { LinkedDiscoveryFile, SiteDescription } from "./generators.js";
import type { ToolRegistry } from "../tools/registry.js";
import type { AgentRequest } from "../types/agent-request.js";
import type { HandledResponse } from "../types/agent-response.js";
import type { ResolvedConfig } from "../types/config.js";

/**
 * Layer 1 — Discovery Router
 *
 * Serves the discovery files. They are public: people may read what agents can do.
 * A file that is switched off is left to the site, which may serve its own.
 */

const LLMS_TXT_PATH = "/llms.txt";
const AGENT_JSON_PATH = "/.well-known/agent.json";
const WEBAGENTS_PATH = "/webagents.md";
const AGENT_TOOLS_PATH = "/.well-known/agent-tools.json";
/** Tool definitions of one major version, e.g. /.well-known/agent-tools/v2.json (ADR-006). */
const VERSIONED_TOOLS_PATH = /^\/\.well-known\/agent-tools\/v(\d+)\.json$/;

const ONE_HOUR = "max-age=3600, stale-while-revalidate=86400";
const FIVE_MINUTES = "max-age=300, stale-while-revalidate=3600";

/** Serve a discovery file, or return null if the request is not for an enabled one. */
export function serveDiscoveryFile(
  request: Pick<AgentRequest, "method" | "url" | "path">,
  config: ResolvedConfig,
  registry: ToolRegistry,
): HandledResponse | null {
  if (request.method !== "GET" && request.method !== "HEAD") return null;

  const { llmsTxt, agentJson, webagentsMd, agentTools, siteUrl } = config.discovery;
  const site: SiteDescription = {
    siteUrl: siteUrl ?? new URL(request.url).origin,
    toolsBasePath: normalizePath(config.tools.basePath),
    tools: config.tools.enabled ? registry.getAllTools() : [],
  };

  // Without a configured address, links are built from the host that the client names. A
  // shared cache must not keep them, or a forged host would reach everybody.
  const cacheScope = siteUrl ? "public" : "private";
  const textFile = (contentType: string, body: string, lifetime: string): HandledResponse =>
    createFile(contentType, body, `${cacheScope}, ${lifetime}`);

  switch (request.path) {
    case LLMS_TXT_PATH:
      return llmsTxt === false
        ? null
        : textFile("text/markdown", generateLlmsTxt(site, llmsTxt, linkedFiles(config)), ONE_HOUR);

    case AGENT_JSON_PATH: {
      if (!agentJson) return null;
      const siteName = (llmsTxt || {}).title ?? new URL(site.siteUrl).host;
      const manifest = generateAgentJson(site, {
        name: siteName,
        description:
          (llmsTxt || {}).description ?? `${siteName} — an agent-friendly web application.`,
        contentSignals: config.content.signals,
        hasLlmsTxt: llmsTxt !== false,
        hasToolDefinitions: agentTools,
        hasConverseEndpoint:
          config.tools.enabled && config.discovery.converseEndpoint !== undefined,
        hasTaskHandlers: config.tools.enabled && registry.getAllTasks().length > 0,
      });
      return textFile("application/json", manifest, ONE_HOUR);
    }

    case WEBAGENTS_PATH:
      return webagentsMd ? textFile("text/markdown", generateWebagentsMd(site), ONE_HOUR) : null;

    case AGENT_TOOLS_PATH:
      return agentTools
        ? textFile("application/json", generateAgentToolsJson(site), FIVE_MINUTES)
        : null;

    default: {
      const majorVersion = VERSIONED_TOOLS_PATH.exec(request.path)?.[1];
      if (majorVersion === undefined || !agentTools || !config.tools.enabled) return null;
      const tools = registry.getToolsOfMajorVersion(Number(majorVersion));
      return tools.length > 0
        ? textFile("application/json", generateAgentToolsJson({ ...site, tools }), FIVE_MINUTES)
        : null;
    }
  }
}

function linkedFiles({ discovery }: ResolvedConfig): LinkedDiscoveryFile[] {
  const files: LinkedDiscoveryFile[] = [];
  if (discovery.agentJson) {
    files.push({
      title: "Agent Manifest",
      path: AGENT_JSON_PATH,
      description: "Agent Handshake Protocol manifest",
    });
  }
  if (discovery.agentTools) {
    files.push({
      title: "Tool Definitions",
      path: AGENT_TOOLS_PATH,
      description: "JSON Schema definitions of all tools",
    });
  }
  if (discovery.webagentsMd) {
    files.push({
      title: "Tool Signatures",
      path: WEBAGENTS_PATH,
      description: "Readable list of all tools",
    });
  }
  return files;
}

function createFile(contentType: string, body: string, cacheControl: string): HandledResponse {
  return {
    handled: true,
    status: 200,
    headers: {
      "Content-Type": `${contentType}; charset=utf-8`,
      "Cache-Control": cacheControl,
      "Access-Control-Allow-Origin": "*",
      "X-Robots-Tag": "noindex",
    },
    body,
    contentType,
  };
}
