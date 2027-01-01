/**
 * What `agentfriendly init` writes. Kept apart from the prompts, so that every
 * combination of answers can be tested.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const FRAMEWORKS = {
  next: "Next.js",
  nuxt: "Nuxt",
  astro: "Astro",
  hono: "Hono",
  express: "Express",
} as const;

export type Framework = keyof typeof FRAMEWORKS;

export function isFramework(value: string): value is Framework {
  return value in FRAMEWORKS;
}

/** The parts of a project that decide which file to write. */
export interface Project {
  readonly framework: Framework | null;
  /** Major version of Next.js, Infinity for a tag such as "latest", or null if not used. */
  readonly nextMajorVersion: number | null;
  /** Whether the application code lives below `src/`. */
  readonly hasSourceFolder: boolean;
}

/** Look at package.json and the folder structure. */
export function inspectProject(projectFolder: string): Project {
  const dependencies = readDependencies(projectFolder);
  const nextVersion = dependencies["next"];
  return {
    framework:
      Object.keys(FRAMEWORKS)
        .filter(isFramework)
        .find((name) => name in dependencies) ?? null,
    nextMajorVersion: nextVersion ? Number(/\d+/.exec(nextVersion)?.[0] ?? Infinity) : null,
    // Next.js ignores a middleware file that is not next to the app or pages folder.
    hasSourceFolder: nextVersion
      ? ["app", "pages"].some((name) => existsSync(join(projectFolder, "src", name)))
      : existsSync(join(projectFolder, "src")),
  };
}

function readDependencies(projectFolder: string): Record<string, string> {
  try {
    const manifest = JSON.parse(readFileSync(join(projectFolder, "package.json"), "utf-8")) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    return { ...manifest.devDependencies, ...manifest.dependencies };
  } catch {
    return {}; // No readable package.json: the user chooses the framework.
  }
}

export interface Answers {
  readonly proactiveMarkdown: "known" | "suspected" | "verified" | false;
  readonly blockTrainingCrawlers: boolean;
  /** Wallet for x402 payments, or null to not charge agents. */
  readonly walletAddress: string | null;
}

export const DEFAULT_ANSWERS: Answers = {
  proactiveMarkdown: "known",
  blockTrainingCrawlers: false,
  walletAddress: null,
};

export interface SetupPlan {
  /** File to write, relative to the project folder. */
  readonly path: string;
  readonly content: string;
  /** What the user still has to do, if the file alone is not enough. */
  readonly nextStep: string | null;
}

/** Decide which file to write for a framework, and with what content. */
export function planSetup(framework: Framework, project: Project, answers: Answers): SetupPlan {
  const config = renderConfig(answers);
  const sourceFolder = project.hasSourceFolder ? "src/" : "";
  const importLine = (packageName: string, name: string): string =>
    `import { ${name} } from "@agent-friendly/${packageName}";\n\n`;

  switch (framework) {
    case "next": {
      const usesProxyFile = (project.nextMajorVersion ?? 0) >= 16;
      return {
        path: `${sourceFolder}${usesProxyFile ? "proxy" : "middleware"}.ts`,
        content: `${importLine("next", "createAgentFriendlyMiddleware")}export default createAgentFriendlyMiddleware(${config});

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
`,
        nextStep: null,
      };
    }
    case "nuxt":
      return {
        path: "server/middleware/agent-friendly.ts",
        content: `${importLine("nuxt/server", "createH3Middleware")}export default createH3Middleware(${config});\n`,
        nextStep: null,
      };
    case "astro":
      return {
        path: "src/middleware.ts",
        content: `${importLine("astro", "createAgentFriendlyMiddleware")}export const onRequest = createAgentFriendlyMiddleware(${config});\n`,
        nextStep: 'Pages need `output: "server"` or `export const prerender = false`.',
      };
    case "hono":
    case "express": {
      const usage = framework === "hono" ? 'app.use("*", agentFriendly)' : "app.use(agentFriendly)";
      return {
        path: `${sourceFolder}agent-friendly.ts`,
        content: `${importLine(framework, "createAgentFriendlyMiddleware")}export const agentFriendly = createAgentFriendlyMiddleware(${config});\n`,
        nextStep: `Import agentFriendly in your app and call ${usage} before your routes.`,
      };
    }
  }
}

function renderConfig({
  proactiveMarkdown,
  blockTrainingCrawlers,
  walletAddress,
}: Answers): string {
  const sections = [
    `  detection: { proactiveMarkdown: ${JSON.stringify(proactiveMarkdown)} },`,
    `  content: { signals: { "ai-train": false, "ai-input": true, search: true } },`,
  ];
  if (blockTrainingCrawlers) {
    sections.push(`  access: { agentTypes: { "training-crawler": "deny-all" } },`);
  }
  if (walletAddress !== null) {
    sections.push(`  monetization: {
    enabled: true,
    walletAddress: ${JSON.stringify(walletAddress)},
    // Test network. For real payments use "base-mainnet" and a facilitator that supports it.
    network: "base-sepolia",
    facilitator: { url: "https://x402.org/facilitator" },
    routes: {
      // "GET /reports/**": { price: "$0.01" },
    },
  },`);
  }
  return `{\n${sections.join("\n")}\n}`;
}
