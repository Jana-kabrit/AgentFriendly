/**
 * Copies data/agents.json to the two places that ship it:
 *
 * - src/data.ts, so the TypeScript package needs no file access at runtime
 *   (Edge Runtime and Cloudflare Workers have no file system)
 * - python_sdk/agentfriendly/data/agents.json, so the Python wheel contains it
 *
 * Run with `pnpm --filter @agent-friendly/ua-database sync` after editing the JSON.
 * Both test suites fail when a copy is out of date.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const pythonCopyPath = resolve(packageRoot, "../../python_sdk/agentfriendly/data/agents.json");

const agentsJson = readFileSync(resolve(packageRoot, "data/agents.json"), "utf-8");

writeFileSync(
  resolve(packageRoot, "src/data.ts"),
  `// Generated from data/agents.json by scripts/sync-data.mjs. Do not edit by hand.
import type { AgentDatabase } from "./types.js";

export const AGENT_DATABASE: AgentDatabase = ${agentsJson.trim()};
`,
);

mkdirSync(dirname(pythonCopyPath), { recursive: true });
writeFileSync(pythonCopyPath, agentsJson);
