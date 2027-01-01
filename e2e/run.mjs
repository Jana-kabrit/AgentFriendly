/**
 * End-to-end tests: installs the packages the way a user would, from packed tarballs, into
 * a real application of each framework, builds it, starts it and sends it requests.
 *
 *   node e2e/run.mjs              all applications
 *   node e2e/run.mjs next16 nuxt4 only these
 *
 * Unit tests cannot replace this. They import from the source folder, where a dependency
 * that is missing from package.json or a file that does not bundle goes unnoticed.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { availableParallelism, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { APPS } from "./apps.mjs";

const REPOSITORY = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const STARTUP_TIMEOUT_MS = 30_000;

const AGENT = {
  "user-agent":
    "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.3; +https://openai.com/gptbot",
};
const PERSON = {
  "user-agent":
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36",
  accept: "text/html,application/xhtml+xml",
  "accept-language": "en",
};

/** Run a command to completion and fail with its output if it fails. */
function run([command, ...parameters], cwd) {
  return new Promise((onSuccess, onFailure) => {
    let output = "";
    const child = spawn(command, parameters, { cwd, env: childEnvironment() });
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("error", onFailure);
    child.on("exit", (code) =>
      code === 0
        ? onSuccess(output)
        : onFailure(
            new Error(`${command} ${parameters.join(" ")} failed:\n${output.slice(-3000)}`),
          ),
    );
  });
}

function childEnvironment(additions = {}) {
  const telemetryOff = { NEXT_TELEMETRY_DISABLED: "1", ASTRO_TELEMETRY_DISABLED: "1" };
  return { ...process.env, ...telemetryOff, ...additions };
}

/** Pack all published packages and return the path of each tarball by package name. */
async function packPackages(targetFolder) {
  const names = ["ua-database", "core", "express", "hono", "next", "nuxt", "astro"];
  await Promise.all(
    names.map((name) =>
      run(["pnpm", "pack", "--pack-destination", targetFolder], join(REPOSITORY, "packages", name)),
    ),
  );
  const files = readdirSync(targetFolder);
  return Object.fromEntries(
    names.map((name) => {
      const file = files.find((candidate) => candidate.startsWith(`agent-friendly-${name}-`));
      return [`@agent-friendly/${name}`, `file:${join(targetFolder, file)}`];
    }),
  );
}

function writeApp(folder, app, tarballs) {
  const adapterPackage = `@agent-friendly/${app.adapter}`;
  const { [adapterPackage]: adapterTarball, ...otherTarballs } = tarballs;
  const manifest = {
    name: "agent-friendly-e2e",
    private: true,
    type: "module",
    dependencies: { ...app.dependencies, [adapterPackage]: adapterTarball },
    overrides: otherTarballs,
  };
  const files = { ...app.files, "package.json": JSON.stringify(manifest, null, 2) };
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), content);
  }
}

async function findFreePort() {
  const server = createServer();
  await new Promise((onListening) => server.listen(0, "127.0.0.1", onListening));
  const { port } = server.address();
  await new Promise((onClose) => server.close(onClose));
  return port;
}

/** Start the application, wait until it answers, run the callback, and stop it. */
async function withServer(app, folder, callback) {
  const port = await findFreePort();
  const [command, ...parameters] = app.start;
  let output = "";
  const server = spawn(command, parameters, {
    cwd: folder,
    env: childEnvironment({ PORT: String(port), HOST: "127.0.0.1", NODE_ENV: "production" }),
    detached: true, // Its own process group, so that children of `npx` stop as well.
  });
  server.stdout.on("data", (chunk) => (output += chunk));
  server.stderr.on("data", (chunk) => (output += chunk));

  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    const deadline = Date.now() + STARTUP_TIMEOUT_MS;
    while (!(await fetch(`${baseUrl}/docs`, { headers: PERSON }).catch(() => null))) {
      if (Date.now() > deadline) throw new Error("The server did not start");
      await new Promise((onTimeout) => setTimeout(onTimeout, 100));
    }
    await callback(baseUrl);
  } catch (error) {
    error.message += `\n--- server output ---\n${output.slice(-2000)}`;
    throw error;
  } finally {
    process.kill(-server.pid, "SIGKILL");
  }
}

/** What every application has to do, whatever framework it uses. */
async function checkApplication(baseUrl, app) {
  const request = (path, headers, init = {}) =>
    fetch(`${baseUrl}${path}`, {
      redirect: "manual",
      ...init,
      headers: { ...headers, ...init.headers },
    });
  const post = (path, headers, body) =>
    request(path, headers, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });

  // An agent receives the page as markdown, with personal data masked.
  const forAgent = await request("/docs", AGENT);
  const markdown = await forAgent.text();
  assert.equal(forAgent.status, 200);
  assert.match(forAgent.headers.get("content-type"), /^text\/markdown/);
  assert.match(markdown, /^---\ntitle: "Probe"\n---\n\n# Docs\n/);
  assert.match(markdown, /Mail \[EMAIL\] or see \[pricing\]\(http/);
  assert.match(markdown, /\| Plan \| Price \|\n\| --- \| --- \|\n\| Pro \| \$20 \|/);
  assert.doesNotMatch(markdown, /Menu|Imprint|jane@/);
  assert.match(forAgent.headers.get("cache-control"), /private/);
  assert.equal(forAgent.headers.get("etag"), null);
  assert.match(forAgent.headers.get("content-signal"), /ai-train=no/);

  // A person receives the original page.
  const forPerson = await request("/docs", PERSON);
  const html = await forPerson.text();
  assert.match(forPerson.headers.get("content-type"), /^text\/html/);
  assert.match(html, /jane@corp\.example/);
  assert.equal(forPerson.headers.get("content-signal"), null);
  if (app.setsVaryForPeople !== false) {
    assert.match(forPerson.headers.get("vary") ?? "", /\bAccept\b(?!-)/);
  }

  // Rules apply to agents, however they write the path, and not to people.
  for (const path of ["/admin/users", "/%61dmin/users"]) {
    const denied = await request(path, AGENT);
    assert.equal(denied.status, 403, path);
    assert.match(denied.headers.get("content-type"), /^text\/markdown/);
    assert.equal(denied.headers.get("cache-control"), "no-store");
  }
  assert.equal((await request("/admin/users", PERSON)).status, 404);

  // A price is announced in the x402 header.
  const unpaid = await request("/paid", AGENT);
  assert.equal(unpaid.status, 402);
  const terms = JSON.parse(atob(unpaid.headers.get("payment-required")));
  assert.equal(terms.accepts[0].amount, "10000");

  // API routes receive the body and know who is asking.
  const echo = await post("/api/echo", AGENT, { question: 1 });
  assert.deepEqual(await echo.json(), {
    received: { question: 1 },
    tier: "known-agent",
    email: "[EMAIL]",
  });

  // Discovery files are public.
  const llmsTxt = await (await request("/llms.txt", PERSON)).text();
  assert.match(llmsTxt, /^# .+\n\n> /);

  if (app.hasTools) {
    const result = await post("/agent/tools/add", AGENT, { first: 2, second: 3 });
    assert.deepEqual(await result.json(), { sum: 5 });
    assert.equal((await post("/agent/tools/add", AGENT, { first: "2" })).status, 400);
    assert.equal((await post("/agent/tools/add", PERSON, { first: 2, second: 3 })).status, 403);
  }
}

/** Rules for agents must not apply to requests that the application sends to itself. */
async function checkOwnRequests(baseUrl) {
  const forPerson = await (await fetch(`${baseUrl}/data`, { headers: PERSON })).text();
  assert.match(forPerson, /<p>code-7, a@b\.io<\/p>/);
  const forAgent = await (await fetch(`${baseUrl}/data`, { headers: AGENT })).text();
  assert.match(forAgent, /# Data\n\ncode-7, \[EMAIL\]/);
}

async function testApp(name, workFolder, tarballs) {
  const app = APPS[name];
  const folder = join(workFolder, name);
  const startedAt = Date.now();
  try {
    writeApp(folder, app, tarballs);
    await run(["npm", "install", "--no-audit", "--no-fund"], folder);
    if (app.build) await run(app.build, folder);
    if (app.prerenderedFile) {
      assert.match(readFileSync(join(folder, app.prerenderedFile), "utf-8"), /<h1>Prerendered/);
    }
    await withServer(app, folder, async (baseUrl) => {
      await checkApplication(baseUrl, app);
      if (app.loadsItsOwnData) await checkOwnRequests(baseUrl);
    });
    console.log(`✓ ${name} (${Math.round((Date.now() - startedAt) / 1000)} s)`);
    return true;
  } catch (error) {
    console.error(`✗ ${name}\n${error.stack}\n`);
    return false;
  }
}

const requestedNames = process.argv.slice(2);
const unknownNames = requestedNames.filter((name) => !(name in APPS));
if (unknownNames.length > 0) {
  console.error(
    `Unknown: ${unknownNames.join(", ")}. Choose from: ${Object.keys(APPS).join(", ")}`,
  );
  process.exit(1);
}

const workFolder = mkdtempSync(join(tmpdir(), "agent-friendly-e2e-"));
try {
  const tarballs = await packPackages(join(workFolder, "tarballs"));
  const queue = requestedNames.length > 0 ? [...requestedNames] : Object.keys(APPS);
  const results = [];
  const worker = async () => {
    for (let name = queue.shift(); name; name = queue.shift()) {
      results.push(await testApp(name, workFolder, tarballs));
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, availableParallelism()) }, worker));
  process.exitCode = results.every(Boolean) ? 0 : 1;
} finally {
  rmSync(workFolder, { recursive: true, force: true });
}
