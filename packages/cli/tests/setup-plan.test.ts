import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { DEFAULT_ANSWERS, inspectProject, planSetup } from "../src/commands/setup-plan.js";

import type { Answers, Framework, Project } from "../src/commands/setup-plan.js";

const PACKAGES_FOLDER = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const WALLET = "0x209693Bc6afc0C5328bA36FaF03C514EF312287C";

let projectFolder: string;
beforeEach(() => {
  projectFolder = mkdtempSync(join(tmpdir(), "agent-friendly-cli-"));
});
afterEach(() => rmSync(projectFolder, { recursive: true, force: true }));

function createProject(dependencies: Record<string, string>, folders: string[] = []): Project {
  writeFileSync(join(projectFolder, "package.json"), JSON.stringify({ dependencies }));
  for (const folder of folders) mkdirSync(join(projectFolder, folder), { recursive: true });
  return inspectProject(projectFolder);
}

describe("inspectProject", () => {
  it.each(["next", "nuxt", "astro", "hono", "express"])("recognises %s", (framework) => {
    expect(createProject({ react: "19", [framework]: "^1.0.0" }).framework).toBe(framework);
  });

  it("copes with a project it does not know", () => {
    expect(createProject({ react: "19" }).framework).toBeNull();
    expect(inspectProject(join(projectFolder, "missing")).framework).toBeNull();
  });
});

describe("the file for Next.js", () => {
  it.each([
    ["^15.0.0", ["app"], "middleware.ts"],
    ["^15.0.0", ["src/app"], "src/middleware.ts"],
    ["14.2.1", ["src/pages"], "src/middleware.ts"],
    ["^16.1.0", ["src/app"], "src/proxy.ts"],
    ["latest", ["app"], "proxy.ts"],
    // A src folder without app or pages does not move the file.
    ["^15.0.0", ["src/lib", "app"], "middleware.ts"],
  ])("version %s with %s is %s", (version, folders, expectedPath) => {
    const project = createProject({ next: version }, folders);
    expect(planSetup("next", project, DEFAULT_ANSWERS).path).toBe(expectedPath);
  });
});

describe("generated files", () => {
  const project: Project = { framework: null, nextMajorVersion: null, hasSourceFolder: false };
  const allAnswers: Array<[string, Answers]> = [
    ["defaults", DEFAULT_ANSWERS],
    [
      "everything",
      { proactiveMarkdown: false, blockTrainingCrawlers: true, walletAddress: WALLET },
    ],
  ];
  const frameworks: Framework[] = ["next", "nuxt", "astro", "hono", "express"];
  const cases = frameworks.flatMap((framework) =>
    allAnswers.map(([label, answers]) => ({ framework, label, answers })),
  );

  it.each(cases)("contain every answer: $framework, $label", ({ framework, answers }) => {
    const { content } = planSetup(framework, project, answers);
    expect(content).toContain(`proactiveMarkdown: ${JSON.stringify(answers.proactiveMarkdown)}`);
    expect(content.includes('"training-crawler": "deny-all"')).toBe(answers.blockTrainingCrawlers);
    expect(content.includes(WALLET)).toBe(answers.walletAddress !== null);
  });

  it("compile against the packages they import", () => {
    const paths = Object.fromEntries(
      frameworks
        .map((name) => [`@agent-friendly/${name}`, [`${PACKAGES_FOLDER}/${name}/dist/index.d.ts`]])
        .concat([["@agent-friendly/nuxt/server", [`${PACKAGES_FOLDER}/nuxt/dist/server.d.ts`]]]),
    ) as Record<string, string[]>;
    const files = cases.map(({ framework, answers }, index) => {
      const path = join(projectFolder, `${framework}-${index}.ts`);
      writeFileSync(path, planSetup(framework, project, answers).content);
      return path;
    });
    const program = ts.createProgram(files, {
      strict: true,
      noEmit: true,
      skipLibCheck: true,
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      types: [],
      paths,
    });
    const problems = ts
      .getPreEmitDiagnostics(program)
      .map(({ messageText }) => ts.flattenDiagnosticMessageText(messageText, "\n"));
    expect(problems).toEqual([]);
  }, 30_000);
});
