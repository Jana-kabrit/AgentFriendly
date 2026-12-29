/** The built command line program, run the way a user does. */
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { AgentFriendlyMiddleware, fromWebRequest } from "@agent-friendly/core";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { AgentFriendlyConfig } from "@agent-friendly/core";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";

const PROGRAM = fileURLToPath(new URL("../dist/bin/agentfriendly.js", import.meta.url));

function run(parameters: string[], cwd = tmpdir()): Promise<{ code: number; output: string }> {
  return new Promise((resolve) => {
    const env = { ...process.env, NO_COLOR: "1" };
    execFile(process.execPath, [PROGRAM, ...parameters], { cwd, env }, (error, stdout, stderr) => {
      resolve({ code: error ? Number(error.code) : 0, output: stdout + stderr });
    });
  });
}

/** Sites with different settings of the SDK, and one that knows nothing about agents. */
const sites = { friendly: "", blocking: "", charging: "", onRequest: "", plain: "" };
const servers: Server[] = [];

beforeAll(async () => {
  const useSdk = (config: AgentFriendlyConfig) => (request: Request) =>
    new AgentFriendlyMiddleware(config).handle(fromWebRequest(request), page);
  const page = (): Response =>
    new Response("<html><body><h1>Hello agents</h1></body></html>", {
      headers: { "content-type": "text/html" },
    });
  const handlers = {
    friendly: useSdk({ access: { deny: ["/private"] } }),
    blocking: useSdk({ access: { agentTypes: { "training-crawler": "deny-all" } } }),
    charging: useSdk({
      monetization: {
        enabled: true,
        walletAddress: "0x209693Bc6afc0C5328bA36FaF03C514EF312287C",
        facilitator: { url: "https://facilitator.example" },
        routes: { "/": { price: "$0.01" } },
      },
    }),
    onRequest: useSdk({ detection: { proactiveMarkdown: false } }),
    plain: async (request: Request) =>
      new URL(request.url).pathname === "/" ? page() : new Response("", { status: 404 }),
  };
  for (const [name, handler] of Object.entries(handlers)) {
    const server = createServer((request, response) => {
      const headers = new Headers(request.headers as Record<string, string>);
      const url = `http://${request.headers.host}${request.url}`;
      void handler(new Request(url, { headers })).then(async (result) => {
        response.writeHead(result.status, Object.fromEntries(result.headers));
        response.end(await result.text());
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    servers.push(server);
    const { port } = server.address() as AddressInfo;
    sites[name as keyof typeof sites] = `127.0.0.1:${port}`;
  }
});
afterAll(() => {
  for (const server of servers) server.close();
});

describe("validate", () => {
  it("passes a site that uses the SDK", async () => {
    const { code, output } = await run(["validate", sites.friendly]);
    expect(output).toContain("Page for a known agent: text/markdown");
    expect(output).toContain("All required checks passed");
    expect(code).toBe(0);
  });

  it.each([
    ["blocking", "Page for a known agent: this agent is not allowed (HTTP 403)"],
    ["charging", "Page for Accept: text/markdown: agents have to pay (HTTP 402)"],
    ["onRequest", "Page for a known agent: text/html, expected text/markdown"],
  ] as const)("passes a site that treats agents differently: %s", async (site, detail) => {
    const { code, output } = await run(["validate", sites[site]]);
    expect(output).toContain(detail);
    expect(output).toContain("All required checks passed");
    expect(code).toBe(0);
  });

  it("fails a site that does not, with a non-zero exit code for CI", async () => {
    const { code, output } = await run(["validate", "--url", `http://${sites.plain}`]);
    expect(output).toContain("Page for Accept: text/markdown: text/html, expected text/markdown");
    expect(code).toBe(1);
  });

  it("explains that a site is unreachable", async () => {
    const closedServer = createServer().listen(0, "127.0.0.1");
    await new Promise((resolve) => closedServer.once("listening", resolve));
    const { port } = closedServer.address() as AddressInfo;
    await new Promise((resolve) => closedServer.close(resolve));

    const { code, output } = await run(["validate", `127.0.0.1:${port}`]);
    expect(output).toContain("ECONNREFUSED");
    expect(code).toBe(1);
  });
});

describe("preview", () => {
  it("fetches the URL given as an argument, as the README shows", async () => {
    const { code, output } = await run(["preview", `${sites.friendly}/docs`]);
    expect(output).toContain(`http://${sites.friendly}/docs`);
    expect(output).toContain("# Hello agents");
    expect(output).toContain("serves markdown to this agent");
    expect(code).toBe(0);
  });

  it("reports refusals", async () => {
    const { output } = await run(["preview", `${sites.friendly}/private`]);
    expect(output).toContain("may not access this page");
  });
});

describe("test-detection", () => {
  it.each([
    [["--ua", "GPTBot/1.0"], "[known-agent]"],
    [["--ua", "curl/8.4.0"], "[suspected-agent]"],
    [["--ua", "Mozilla/5.0 (X11; Linux x86_64; rv:145.0) Gecko/20100101 Firefox/145.0"], "[human]"],
    [["--accept", "text/markdown"], "[suspected-agent]"],
    [[], "[human]"],
  ])("%s → %s", async (parameters, tier) => {
    expect((await run(["test-detection", ...parameters])).output).toContain(`Resolved: ${tier}`);
  });
});

describe("init", () => {
  let projectFolder: string;
  beforeEach(() => {
    projectFolder = mkdtempSync(join(tmpdir(), "agent-friendly-init-"));
    writeFileSync(join(projectFolder, "package.json"), '{"dependencies":{"astro":"5"}}');
  });
  afterEach(() => rmSync(projectFolder, { recursive: true, force: true }));
  const target = (): string => join(projectFolder, "src/middleware.ts");

  it("creates the file and its folder", async () => {
    const { code } = await run(["init", "--yes"], projectFolder);
    expect(code).toBe(0);
    expect(readFileSync(target(), "utf-8")).toContain("export const onRequest");
  });

  it("does not overwrite a file unless told to", async () => {
    await run(["init", "--yes"], projectFolder);
    writeFileSync(target(), "// mine");
    expect((await run(["init", "--yes"], projectFolder)).code).toBe(1);
    expect(readFileSync(target(), "utf-8")).toBe("// mine");
    expect((await run(["init", "--yes", "--force"], projectFolder)).code).toBe(0);
    expect(readFileSync(target(), "utf-8")).toContain("onRequest");
  });

  it("rejects an unknown framework", async () => {
    const { code, output } = await run(["init", "--framework", "rails"], projectFolder);
    expect(output).toContain('Unknown framework "rails"');
    expect(code).toBe(1);
    expect(existsSync(target())).toBe(false);
  });
});

describe("the program", () => {
  it("prints the version of the package", async () => {
    const manifest = readFileSync(new URL("../package.json", import.meta.url), "utf-8");
    const { version } = JSON.parse(manifest) as { version: string };
    expect((await run(["--version"])).output.trim()).toBe(version);
  });

  it("fails on unknown commands and options", async () => {
    expect((await run(["frobnicate"])).code).toBe(1);
    expect((await run(["validate", "--frobnicate"])).code).toBe(1);
    expect((await run([])).code).toBe(0);
  });
});
