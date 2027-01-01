/**
 * `agentfriendly init` — sets up the SDK in a project.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { confirm, input, select } from "@inquirer/prompts";

import { divider, header, info, success, warn } from "../utils/output.js";

import {
  DEFAULT_ANSWERS,
  FRAMEWORKS,
  inspectProject,
  isFramework,
  planSetup,
} from "./setup-plan.js";

import type { Answers, Framework, Project } from "./setup-plan.js";

export interface InitOptions {
  readonly framework?: string | undefined;
  /** Overwrite an existing file without asking. */
  readonly force?: boolean | undefined;
  /** Use the detected framework and default answers instead of asking. */
  readonly yes?: boolean | undefined;
}

/** Returns whether the project was set up. */
export async function runInit(options: InitOptions, projectFolder: string): Promise<boolean> {
  header("AgentFriendly Setup");
  divider();

  const project = inspectProject(projectFolder);
  const framework = await chooseFramework(options, project);
  const answers = options.yes ? DEFAULT_ANSWERS : await askQuestions();
  const { path, content, nextStep } = planSetup(framework, project, answers);

  const targetPath = join(projectFolder, path);
  if (existsSync(targetPath) && !options.force) {
    const mayOverwrite =
      !options.yes &&
      (await confirm({ message: `${path} already exists. Overwrite?`, default: false }));
    if (!mayOverwrite) {
      warn(`${path} already exists and was not changed. Use --force to overwrite it.`);
      return false;
    }
  }
  mkdirSync(dirname(targetPath), { recursive: true });
  writeFileSync(targetPath, content, "utf-8");

  divider();
  success(`Wrote ${path}`);
  info(`Install the package: npm install @agent-friendly/${framework}`);
  if (nextStep) info(nextStep);
  info("Then start your site and run: npx @agent-friendly/cli validate <url>");
  divider();
  return true;
}

async function chooseFramework(options: InitOptions, project: Project): Promise<Framework> {
  const { framework: requested } = options;
  if (requested !== undefined) {
    if (isFramework(requested)) return requested;
    throw new Error(
      `Unknown framework "${requested}". Use one of: ${Object.keys(FRAMEWORKS).join(", ")}`,
    );
  }

  const detected = project.framework;
  if (options.yes) {
    if (detected) return detected;
    throw new Error("No supported framework found in package.json. Use --framework <name>.");
  }
  if (detected && (await confirm({ message: `Set up ${FRAMEWORKS[detected]}?`, default: true }))) {
    return detected;
  }
  return select({
    message: "Choose your framework:",
    choices: Object.keys(FRAMEWORKS)
      .filter(isFramework)
      .map((value) => ({ value, name: FRAMEWORKS[value] })),
  });
}

async function askQuestions(): Promise<Answers> {
  const proactiveMarkdown = await select<Answers["proactiveMarkdown"]>({
    message: "Which agents should receive markdown without asking for it?",
    choices: [
      { value: "known", name: "Known agents (GPTBot, Claude, ...) — recommended" },
      { value: "suspected", name: "Also unknown clients that do not look like a browser" },
      { value: "verified", name: "Only agents that prove their identity" },
      { value: false, name: "None: only answer requests for markdown" },
    ],
    default: "known",
  });
  const blockTrainingCrawlers = await confirm({
    message: "Block crawlers that collect training data (GPTBot, ClaudeBot, ...)?",
    default: false,
  });
  const chargesAgents = await confirm({
    message: "Charge agents for some pages with x402? (needs a USDC wallet)",
    default: false,
  });
  const walletAddress = chargesAgents
    ? await input({
        message: "Wallet address (Base network):",
        validate: (value) =>
          /^0x[0-9a-fA-F]{40}$/.test(value) || "Enter an address like 0x followed by 40 digits",
      })
    : null;
  return { proactiveMarkdown, blockTrainingCrawlers, walletAddress };
}
