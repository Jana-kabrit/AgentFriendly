import type { LlmsTxtConfig, ContentSignalsConfig } from "../types/config.js";
import type { JsonSchemaProperty, ToolDefinition } from "../types/tool-definition.js";

/**
 * Layer 1 — Discovery File Generators
 *
 * Builds the files that tell agents what a site offers, from the configuration and the
 * registered tools:
 *
 * - /llms.txt                     — overview for language models (llmstxt.org)
 * - /.well-known/agent.json       — Agent Handshake Protocol manifest (draft 0.1)
 * - /webagents.md                 — tool signatures for browser agents
 * - /.well-known/agent-tools.json — full JSON Schema tool definitions
 */

/** What every generator needs to know about the site. */
export interface SiteDescription {
  /** Origin that links are built from, e.g. "https://example.com". */
  readonly siteUrl: string;
  /** Path below which tool endpoints live, e.g. "/agent". */
  readonly toolsBasePath: string;
  readonly tools: readonly ToolDefinition[];
}

// ---------------------------------------------------------------------------
// llms.txt
// ---------------------------------------------------------------------------

/** The optional files that llms.txt can link to, with the path each is served at. */
export interface LinkedDiscoveryFile {
  readonly title: string;
  readonly path: string;
  readonly description: string;
}

/**
 * Generate /llms.txt following the llmstxt.org format: a title, a summary, and sections
 * of links in the form `- [title](url): description`.
 */
export function generateLlmsTxt(
  site: SiteDescription,
  config: LlmsTxtConfig = {},
  linkedFiles: readonly LinkedDiscoveryFile[] = [],
): string {
  const siteName = config.title ?? new URL(site.siteUrl).host;
  const sections = new Map<string, string[]>();
  const addLink = (section: string, title: string, url: string, description: string): void => {
    const link = `- [${title}](${new URL(url, site.siteUrl).href}): ${description}`;
    sections.set(section, [...(sections.get(section) ?? []), link]);
  };

  for (const entry of config.manualEntries ?? []) {
    addLink(entry.section ?? "Pages", entry.title ?? entry.url, entry.url, entry.description);
  }
  for (const { tool, description } of site.tools) {
    addLink("Tools", tool, `${site.toolsBasePath}/tools/${tool}`, `${description} (POST)`);
  }
  for (const { title, path, description } of linkedFiles) {
    addLink("Agent Discovery", title, path, description);
  }

  const summary = config.description ?? `${siteName} — an agent-friendly web application.`;
  const sectionTexts = [...sections].map(
    ([section, links]) => `## ${section}\n\n${links.join("\n")}\n`,
  );
  return [`# ${siteName}\n`, `> ${summary}\n`, ...sectionTexts].join("\n");
}

// ---------------------------------------------------------------------------
// agent.json (AHP manifest)
// ---------------------------------------------------------------------------

export interface AgentJsonOptions {
  readonly name: string;
  readonly description: string;
  readonly contentSignals?: ContentSignalsConfig;
  readonly hasLlmsTxt: boolean;
  readonly hasToolDefinitions: boolean;
  /** Whether POST {basePath}/converse is available (AHP MODE2). */
  readonly hasConverseEndpoint: boolean;
  /** Whether any task handler is registered (AHP MODE3). */
  readonly hasTaskHandlers: boolean;
}

/** Generate the AHP manifest served at /.well-known/agent.json. */
export function generateAgentJson(site: SiteDescription, options: AgentJsonOptions): string {
  const absolute = (path: string): string => new URL(path, site.siteUrl).href;
  const { contentSignals } = options;

  const manifest = {
    ahp: "0.1",
    modes: [
      "MODE1",
      ...(options.hasConverseEndpoint ? ["MODE2"] : []),
      ...(options.hasTaskHandlers ? ["MODE3"] : []),
    ],
    name: options.name,
    description: options.description,
    endpoints: {
      ...(options.hasLlmsTxt ? { content: absolute("/llms.txt") } : {}),
      ...(options.hasToolDefinitions ? { tools: absolute("/.well-known/agent-tools.json") } : {}),
      ...(options.hasConverseEndpoint
        ? { converse: absolute(`${site.toolsBasePath}/converse`) }
        : {}),
      ...(options.hasTaskHandlers ? { task: absolute(`${site.toolsBasePath}/tasks`) } : {}),
    },
    content_signals: {
      ai_train: contentSignals?.["ai-train"] ?? false,
      ai_input: contentSignals?.["ai-input"] ?? true,
      search: contentSignals?.["search"] ?? true,
    },
    ...(site.tools.length > 0 ? { tools: site.tools.map(summarizeTool) } : {}),
  };
  return JSON.stringify(manifest, null, 2);
}

function summarizeTool(tool: ToolDefinition): Record<string, unknown> {
  return {
    name: tool.tool,
    description: tool.description,
    version: tool.version ?? "1.0.0",
    tags: tool.tags ?? [],
    ...(tool.pricing ? { pricing: tool.pricing } : {}),
  };
}

// ---------------------------------------------------------------------------
// webagents.md
// ---------------------------------------------------------------------------

/** Generate /webagents.md: the signature and endpoint of every tool, for agents to read. */
export function generateWebagentsMd(site: SiteDescription): string {
  if (site.tools.length === 0) return "# Agent Tools\n\nNo tools are currently registered.\n";

  const introduction = [
    "# Agent Tools",
    "",
    "Functions that AI agents can call on this site. Send the arguments as a JSON object in",
    "a POST request to the endpoint of the function.",
    "",
  ];
  return [...introduction, ...site.tools.flatMap((tool) => describeTool(tool, site))].join("\n");
}

function describeTool(tool: ToolDefinition, site: SiteDescription): string[] {
  const properties = Object.entries(tool.schema?.properties ?? {});
  const isRequired = (name: string): boolean => tool.schema?.required?.includes(name) ?? false;

  const signature = properties
    .map(([name, property]) => `${name}${isRequired(name) ? "" : "?"}: ${typescriptType(property)}`)
    .join("; ");
  const parameterRows = properties.map(
    ([name, property]) =>
      `| \`${name}\` | \`${typescriptType(property).replaceAll("|", "\\|")}\` | ${isRequired(name) ? "Yes" : "No"} | ${property.description ?? ""} |`,
  );

  return [
    `## ${tool.tool}`,
    "",
    tool.description,
    "",
    `Endpoint: \`POST ${new URL(`${site.toolsBasePath}/tools/${tool.tool}`, site.siteUrl).href}\``,
    `Version: ${tool.version ?? "1.0.0"}`,
    "",
    "```typescript",
    `async function ${tool.tool}(input: { ${signature} }): Promise<unknown>`,
    "```",
    "",
    ...(parameterRows.length > 0
      ? [
          "| Parameter | Type | Required | Description |",
          "| --- | --- | --- | --- |",
          ...parameterRows,
          "",
        ]
      : []),
  ];
}

const TYPESCRIPT_TYPES: Readonly<Record<string, string>> = {
  integer: "number",
  array: "unknown[]",
  object: "Record<string, unknown>",
};

function typescriptType(property: JsonSchemaProperty): string {
  if (property.enum) return property.enum.map((value) => JSON.stringify(value)).join(" | ");
  return [property.type]
    .flat()
    .map((type) => TYPESCRIPT_TYPES[type] ?? type)
    .join(" | ");
}

// ---------------------------------------------------------------------------
// agent-tools.json
// ---------------------------------------------------------------------------

/** Generate /.well-known/agent-tools.json: everything an agent needs to call the tools. */
export function generateAgentToolsJson(site: SiteDescription): string {
  const tools = Object.fromEntries(
    site.tools.map((tool) => [
      tool.tool,
      {
        name: tool.tool,
        description: tool.description,
        version: tool.version ?? "1.0.0",
        endpoint: new URL(`${site.toolsBasePath}/tools/${tool.tool}`, site.siteUrl).href,
        method: "POST",
        inputSchema: tool.schema
          ? { $schema: "http://json-schema.org/draft-07/schema#", ...tool.schema }
          : null,
        pricing: tool.pricing ?? null,
        minTier: tool.minTier ?? "known-agent",
        tenantScoped: tool.tenantScoped ?? false,
        tags: tool.tags ?? [],
      },
    ]),
  );
  const manifest = {
    $schema: "https://agentfriendly.dev/schemas/agent-tools.json",
    version: "1.0.0",
    site: site.siteUrl,
    tools,
  };
  return JSON.stringify(manifest, null, 2);
}
