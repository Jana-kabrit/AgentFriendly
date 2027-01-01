#!/usr/bin/env node
/**
 * Command line entry point of @agent-friendly/cli.
 */
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";

import pc from "picocolors";

import { runInit } from "../commands/init.js";
import { runPreview } from "../commands/preview.js";
import { runTestDetection } from "../commands/test-detection.js";
import { runValidate } from "../commands/validate.js";

const DEFAULT_URL = "http://localhost:3000";

const HELP = `
  ${pc.bold("agentfriendly")} <command> [options]

  ${pc.bold("Commands")}
    init                Set up the SDK in the current project
    validate [url]      Check how a running site treats agents and people
    preview [url]       Show what an agent receives from a page
    test-detection      Show how the SDK classifies a request

  ${pc.bold("Options")}
    --framework <name>  init: next, nuxt, astro, hono or express
    --yes, -y           init: use the detected framework and defaults, without questions
    --force             init: overwrite an existing file
    --url <url>         validate, preview: same as [url]; default ${DEFAULT_URL}
    --ua <string>       preview, test-detection: User-Agent to send
    --accept <string>   preview, test-detection: Accept header to send
    --help, -h          Show this help
    --version, -v       Show the version

  ${pc.bold("Examples")}
    agentfriendly init
    agentfriendly validate https://example.com
    agentfriendly preview https://example.com/docs --ua "ClaudeBot/1.0"
    agentfriendly test-detection --ua "GPTBot/1.0"
`;

function readVersion(): string {
  const manifest = readFileSync(new URL("../../package.json", import.meta.url), "utf-8");
  return (JSON.parse(manifest) as { version: string }).version;
}

/** Run a command. Returns whether it succeeded, which becomes the exit code. */
async function main(): Promise<boolean> {
  const { values: options, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      accept: { type: "string" },
      force: { type: "boolean" },
      framework: { type: "string" },
      help: { type: "boolean", short: "h" },
      ua: { type: "string" },
      url: { type: "string" },
      version: { type: "boolean", short: "v" },
      yes: { type: "boolean", short: "y" },
    },
  });
  const [command, positionalUrl] = positionals;
  const url = positionalUrl ?? options.url ?? DEFAULT_URL;

  if (options.version) {
    console.log(readVersion());
    return true;
  }
  if (options.help || command === undefined) {
    console.log(HELP);
    return true;
  }

  switch (command) {
    case "init":
      return runInit(options, process.cwd());
    case "validate":
      return runValidate({ url });
    case "preview":
      return runPreview({ url, userAgent: options.ua, accept: options.accept });
    case "test-detection":
      await runTestDetection({ userAgent: options.ua, accept: options.accept });
      return true;
    default:
      console.error(pc.red(`  Unknown command: ${command}`));
      console.log(HELP);
      return false;
  }
}

try {
  process.exitCode = (await main()) ? 0 : 1;
} catch (error) {
  console.error(pc.red(`  ${error instanceof Error ? error.message : String(error)}`));
  process.exitCode = 1;
}
