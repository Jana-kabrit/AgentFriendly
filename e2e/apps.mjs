/**
 * One small application per framework. All of them serve the same routes, so that the same
 * checks apply to all:
 *
 * - GET  /docs      — an HTML page with a table and an email address
 * - POST /api/echo  — returns the received JSON, the caller's tier and an email address
 */
const PAGE_CONTENT = `<h1>Docs</h1><p>Mail jane@corp.example or see <a href="/pricing">pricing</a>.</p><table><thead><tr><th>Plan</th><th>Price</th></tr></thead><tbody><tr><td>Pro</td><td>$20</td></tr></tbody></table>`;
const PAGE = `<html><head><title>Probe</title></head><body><nav>Menu</nav><main>${PAGE_CONTENT}</main><footer>Imprint</footer></body></html>`;

const CONFIG = `{
  access: { deny: ["/admin/**"] },
  privacy: { enabled: true },
  monetization: {
    enabled: true,
    walletAddress: "0x209693Bc6afc0C5328bA36FaF03C514EF312287C",
    facilitator: { url: "https://facilitator.example" },
    routes: { "/paid": { price: "$0.01" } },
  },
}`;

const createInstance = (adapter) => `
import { AgentFriendlyMiddleware } from "@agent-friendly/${adapter}";
const agentFriendly = new AgentFriendlyMiddleware(${CONFIG});
agentFriendly.registerTool(
  {
    tool: "add",
    description: "Add two numbers",
    schema: {
      type: "object",
      properties: { first: { type: "number" }, second: { type: "number" } },
      required: ["first", "second"],
    },
  },
  ({ first, second }) => ({ sum: Number(first) + Number(second) }),
);`;

/** Compiles an application with the strictest settings, as many projects do. */
const TSCONFIG = JSON.stringify({
  compilerOptions: {
    strict: true,
    exactOptionalPropertyTypes: true,
    module: "nodenext",
    target: "es2022",
    lib: ["es2022"],
    types: ["node"],
    outDir: "dist",
  },
  include: ["*.ts"],
});

const CHECK_TYPES_FOR_BUNDLER =
  "--noEmit --strict --module esnext --moduleResolution bundler --target es2022 --skipLibCheck";

const express = {
  adapter: "express",
  files: {
    "tsconfig.json": TSCONFIG,
    "app.ts": `${createInstance("express")}
import express from "express";
import { createAgentFriendlyMiddleware, getAgentContext } from "@agent-friendly/express";
const app = express();
app.use(createAgentFriendlyMiddleware(agentFriendly));
app.use(express.json());
app.get("/docs", (_request, response) => void response.send(${JSON.stringify(PAGE)}));
app.post("/api/echo", (request, response) => {
  response.json({ received: request.body, tier: getAgentContext()?.tier, email: "a@b.io" });
});
app.listen(Number(process.env.PORT), "127.0.0.1");`,
  },
  build: ["npx", "tsc"],
  start: ["node", "dist/app.js"],
  hasTools: true,
};

const hono = {
  adapter: "hono",
  files: {
    "tsconfig.json": TSCONFIG,
    "worker.ts": `${createInstance("hono")}
import { Hono } from "hono";
import { createAgentFriendlyMiddleware, getAgentContext } from "@agent-friendly/hono";
const app = new Hono();
app.use("*", createAgentFriendlyMiddleware(agentFriendly));
app.get("/docs", (context) => context.html(${JSON.stringify(PAGE)}));
app.post("/api/echo", async (context) =>
  context.json({
    received: await context.req.json(),
    tier: getAgentContext(context)?.tier,
    email: "a@b.io",
  }),
);
export default app;`,
    "build.mjs": `
import { execSync } from "node:child_process";
import { build } from "esbuild";
execSync("npx tsc", { stdio: "inherit" });
await build({
  entryPoints: ["dist/worker.js"], outfile: "bundle.mjs", bundle: true, format: "esm",
  conditions: ["workerd", "worker"], external: ["node:*"],
});`,
    "serve.mjs": `
import { Miniflare } from "miniflare";
const worker = new Miniflare({
  modules: true, scriptPath: "bundle.mjs", host: "127.0.0.1", port: Number(process.env.PORT),
  compatibilityDate: "2025-01-01", compatibilityFlags: ["nodejs_als"],
});
await worker.ready;`,
  },
  build: ["node", "build.mjs"],
  start: ["node", "serve.mjs"],
  hasTools: true,
};

const next = (entryFile) => ({
  adapter: "next",
  files: {
    [entryFile]: `${createInstance("next")}
import { createAgentFriendlyMiddleware } from "@agent-friendly/next";
export default createAgentFriendlyMiddleware(agentFriendly);
export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };`,
    // `next build` checks the types as well.
    "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true } }),
    "app/layout.tsx": `
import type { ReactNode } from "react";
export const metadata = { title: "Probe" };
export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="en"><body><nav>Menu</nav>{children}<footer>Imprint</footer></body></html>;
}`,
    "app/docs/page.tsx": `
export default function Page() { return <main dangerouslySetInnerHTML={{ __html: ${JSON.stringify(PAGE_CONTENT)} }} />; }`,
    "app/api/echo/route.ts": `
import { getAgentContext, withAgentFriendly } from "@agent-friendly/next";
export const POST = withAgentFriendly(async (request) =>
  Response.json({ received: await request.json(), tier: getAgentContext()?.tier, email: "a@b.io" }),
);`,
  },
  build: ["npx", "next", "build"],
  start: ["npx", "next", "start"],
  hasTools: true,
  // Next.js replaces the Vary header of prerendered pages.
  setsVaryForPeople: false,
});

const NUXT_OPTIONS = `
  compatibilityDate: "2026-01-01", telemetry: false, pages: true,
  routeRules: { "/static": { prerender: true } },`;

const nuxt = (sourceFolder) => ({
  adapter: "nuxt",
  files: {
    "nuxt.config.ts": `
export default defineNuxtConfig({${NUXT_OPTIONS}
  modules: ["@agent-friendly/nuxt"], agentFriendly: ${CONFIG},
});`,
    [`${sourceFolder}app.vue`]: `<template><div><nav>Menu</nav><NuxtPage /><footer>Imprint</footer></div></template>`,
    [`${sourceFolder}pages/docs.vue`]: `
<script setup>useHead({ title: "Probe" })</script>
<template><main>${PAGE_CONTENT}</main></template>`,
    // Both ways to load data: $fetch sends no headers, useFetch those of the visitor.
    [`${sourceFolder}pages/data.vue`]: `
<script setup>
const { data: secret } = await useAsyncData("secret", () => $fetch("/admin/secret"));
const { data: contact } = await useFetch("/admin/contact");
</script>
<template><main><h1>Data</h1><p>{{ secret?.code }}, {{ contact?.mail }}</p></main></template>`,
    [`${sourceFolder}pages/static.vue`]: `<template><main><h1>Prerendered</h1></main></template>`,
    "server/routes/admin/secret.ts": `export default defineEventHandler(() => ({ code: "code-7" }));`,
    "server/routes/admin/contact.ts": `export default defineEventHandler(() => ({ mail: "a@b.io" }));`,
    "server/api/echo.post.ts": `
import { getAgentContext } from "@agent-friendly/nuxt/server";
export default defineEventHandler(async (event) => ({
  received: await readBody(event), tier: getAgentContext(event)?.tier, email: "a@b.io",
}));`,
  },
  build: ["npx", "nuxt", "build"],
  start: ["node", ".output/server/index.mjs"],
  prerenderedFile: ".output/public/static/index.html",
  loadsItsOwnData: true,
});

/** Nitro emulates requests on platforms like this one, which takes other paths in the adapter. */
const nuxtOnLambda = (sourceFolder) => {
  const { files, ...app } = nuxt(sourceFolder);
  return {
    ...app,
    files: {
      ...files,
      "nuxt.config.ts": `export default defineNuxtConfig({${NUXT_OPTIONS}});`,
      "server/middleware/agent-friendly.ts": `${createInstance("nuxt/server")}
import { createH3Middleware } from "@agent-friendly/nuxt/server";
export default createH3Middleware(agentFriendly);`,
      "serve.mjs": `
import { createServer } from "node:http";
import { text } from "node:stream/consumers";
import { handler } from "./.output/server/index.mjs";
createServer(async (request, response) => {
  const url = new URL(request.url, "http://localhost");
  const result = await handler({
    version: "2.0",
    rawPath: url.pathname,
    queryStringParameters: Object.fromEntries(url.searchParams),
    headers: request.headers,
    requestContext: { http: { method: request.method } },
    body: await text(request),
  }, {});
  response.writeHead(result.statusCode, { ...result.headers, "set-cookie": result.cookies ?? [] });
  response.end(Buffer.from(result.body, result.isBase64Encoded ? "base64" : "utf8"));
}).listen(Number(process.env.PORT), "127.0.0.1");`,
    },
    build: ["npx", "nuxt", "build", "--preset", "aws-lambda"],
    start: ["node", "serve.mjs"],
    hasTools: true,
  };
};

const astro = {
  adapter: "astro",
  files: {
    "astro.config.mjs": `
import node from "@astrojs/node";
import { defineConfig } from "astro/config";
import agentFriendly from "@agent-friendly/astro";
export default defineConfig({
  output: "server", adapter: node({ mode: "standalone" }), integrations: [agentFriendly(${CONFIG})],
});`,
    "types.ts": `
import { defineConfig } from "astro/config";
import agentFriendly from "@agent-friendly/astro";
export default defineConfig({ integrations: [agentFriendly({ access: { deny: ["/admin/**"] } })] });`,
    "src/pages/docs.astro": PAGE,
    "src/pages/api/echo.js": `
export const POST = async ({ request, locals }) =>
  Response.json({ received: await request.json(), tier: locals.agentFriendly?.tier, email: "a@b.io" });`,
  },
  build: ["sh", "-c", `npx tsc ${CHECK_TYPES_FOR_BUNDLER} types.ts && npx astro build`],
  start: ["node", "dist/server/entry.mjs"],
  // Astro 5 and later only believe a Host header listed in security.allowedDomains.
  usesHostHeader: false,
};

const TYPESCRIPT = { typescript: "5", "@types/node": "22" };
const TYPESCRIPT_FOR_REACT = { ...TYPESCRIPT, "@types/react": "19" };

/** The oldest supported and the newest major version of every framework. */
export const APPS = {
  express4: {
    ...express,
    dependencies: { express: "4", "@types/express": "4", ...TYPESCRIPT },
  },
  express5: {
    ...express,
    dependencies: { express: "5", "@types/express": "5", ...TYPESCRIPT },
  },
  "hono4-worker": {
    ...hono,
    dependencies: { hono: "4", esbuild: "0", miniflare: "4", ...TYPESCRIPT },
  },
  "hono5-worker": {
    ...hono,
    dependencies: { hono: "5", esbuild: "0", miniflare: "4", ...TYPESCRIPT },
  },
  next15: {
    ...next("middleware.ts"),
    dependencies: { next: "15", react: "19", "react-dom": "19", ...TYPESCRIPT_FOR_REACT },
  },
  next16: {
    ...next("proxy.ts"),
    dependencies: { next: "16", react: "19", "react-dom": "19", ...TYPESCRIPT_FOR_REACT },
  },
  nuxt3: { ...nuxt(""), dependencies: { nuxt: "3", vue: "3", "vue-router": "4" } },
  nuxt4: { ...nuxt("app/"), dependencies: { nuxt: "4", vue: "3", "vue-router": "latest" } },
  "nuxt4-lambda": {
    ...nuxtOnLambda("app/"),
    dependencies: { nuxt: "4", vue: "3", "vue-router": "latest" },
  },
  astro4: { ...astro, dependencies: { astro: "4", "@astrojs/node": "8", ...TYPESCRIPT } },
  astro7: { ...astro, dependencies: { astro: "7", "@astrojs/node": "latest", ...TYPESCRIPT } },
};
