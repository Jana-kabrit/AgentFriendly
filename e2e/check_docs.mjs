/**
 * Type-checks every TypeScript and JavaScript sample in the documentation against the built
 * packages, so that no page describes an option or a function that does not exist.
 *
 *   pnpm --filter "./packages/*" build && node e2e/check_docs.mjs
 *
 * The Python samples are run by python_sdk/tests/test_documentation.py.
 */
import { spawnSync } from "node:child_process";
import { globSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPOSITORY = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const WORK_FOLDER = join(REPOSITORY, "e2e", ".documentation-samples");
const DOCUMENTS = ["README.md", "packages/*/README.md", "docs-site/src/content/docs/**/*.{md,mdx}"];

/** What samples take for granted, such as the reader's own database. */
const GLOBALS = `
import type { Express } from "express";
import type { Hono } from "hono";
import type * as adapter from "@agent-friendly/express";

declare global {
  const createAgentFriendlyMiddleware: typeof adapter.createAgentFriendlyMiddleware;
  const agentFriendly: adapter.AgentFriendlyMiddleware;
  const definition: adapter.ToolDefinition;
  const app: Express;
  const honoApp: Hono;
  const database: any;
  const sessionId: string;
  function renderPage(request: Request): Promise<Response>;

  // Nuxt makes these available everywhere.
  function defineNuxtConfig(config: {
    modules: string[];
    agentFriendly: adapter.AgentFriendlyConfig;
  }): unknown;
  const defineEventHandler: typeof import("h3").defineEventHandler;

  namespace Express {
    interface Request {
      user: { id: string; organizationId: string };
    }
  }
}
`;

/** Where the packages that samples import are installed. */
const DEPENDENCIES = {
  "@types/express": "packages/express",
  "@types/node": "packages/core",
  astro: "packages/astro",
  express: "packages/express",
  h3: "packages/nuxt",
  hono: "packages/hono",
  next: "packages/next",
};

const COMPILER_OPTIONS = {
  strict: true,
  exactOptionalPropertyTypes: true,
  noEmit: true,
  allowJs: true,
  checkJs: true,
  module: "esnext",
  moduleResolution: "bundler",
  target: "es2022",
  lib: ["es2022", "dom"],
  types: ["node"],
  skipLibCheck: true,
};

function link(name, target) {
  const path = join(WORK_FOLDER, "node_modules", name);
  mkdirSync(dirname(path), { recursive: true });
  symlinkSync(target, path);
}

/** Write each sample to a file that is named after its document and line. */
function writeSamples() {
  let count = 0;
  for (const document of globSync(DOCUMENTS, { cwd: REPOSITORY })) {
    const text = readFileSync(join(REPOSITORY, document), "utf-8");
    for (const sample of text.matchAll(/^```(typescript|javascript)\b.*\n([\s\S]*?)^```$/gm)) {
      const [, language, code] = sample;
      const line = text.slice(0, sample.index).split("\n").length;
      const extension = language === "typescript" ? "ts" : "mjs";
      const name = `${document.replaceAll(/[/\\.]/g, "_")}_line_${line}.${extension}`;
      // An export makes the file a module, so that samples do not share variables.
      writeFileSync(join(WORK_FOLDER, name), `${code}\nexport {};\n`);
      count += 1;
    }
  }
  return count;
}

rmSync(WORK_FOLDER, { recursive: true, force: true });
mkdirSync(WORK_FOLDER, { recursive: true });
try {
  for (const name of ["core", "express", "hono", "next", "nuxt", "astro", "ua-database"]) {
    link(`@agent-friendly/${name}`, join(REPOSITORY, "packages", name));
  }
  for (const [name, owner] of Object.entries(DEPENDENCIES)) {
    link(name, join(REPOSITORY, owner, "node_modules", name));
  }
  writeFileSync(join(WORK_FOLDER, "globals.d.ts"), GLOBALS);
  writeFileSync(
    join(WORK_FOLDER, "tsconfig.json"),
    JSON.stringify({ compilerOptions: COMPILER_OPTIONS, include: ["*"] }),
  );
  const count = writeSamples();
  const compiler = join(REPOSITORY, "node_modules", "typescript", "bin", "tsc");
  const { status, stdout } = spawnSync(process.execPath, [compiler, "--pretty", "false"], {
    cwd: WORK_FOLDER,
    encoding: "utf-8",
  });
  console.log(stdout || `✓ ${count} samples in ${relative(process.cwd(), REPOSITORY) || "."}`);
  process.exitCode = status ?? 1;
} finally {
  rmSync(WORK_FOLDER, { recursive: true, force: true });
}
