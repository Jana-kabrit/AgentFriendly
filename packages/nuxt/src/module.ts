import { assertPlainData } from "@agent-friendly/core";
import { addServerHandler, createResolver, defineNuxtModule } from "@nuxt/kit";

import type { AgentFriendlyConfig } from "@agent-friendly/core";
import type { NuxtModule } from "@nuxt/schema";

/** Options of the `agentFriendly` key in nuxt.config.ts. */
export type ModuleOptions = AgentFriendlyConfig;

/**
 * @agent-friendly/nuxt — Nuxt Module
 *
 * ```typescript
 * // nuxt.config.ts
 * export default defineNuxtConfig({
 *   modules: ["@agent-friendly/nuxt"],
 *   agentFriendly: {
 *     access: { deny: ["/admin/**"] },
 *   },
 * });
 * ```
 *
 * The options become private runtime configuration, so they have to be plain data. Set
 * secrets with environment variables, for example
 * `NUXT_AGENT_FRIENDLY_MULTI_TENANCY_TOKEN_SECRET`.
 *
 * For functions, regular expressions or tools, leave the module out and create the
 * middleware in `server/middleware/agent-friendly.ts` with `createH3Middleware` from
 * "@agent-friendly/nuxt/server".
 */
const agentFriendlyModule: NuxtModule<ModuleOptions> = defineNuxtModule<ModuleOptions>({
  meta: {
    name: "@agent-friendly/nuxt",
    configKey: "agentFriendly",
    compatibility: { nuxt: ">=3.0.0" },
  },
  setup(options, nuxt) {
    assertPlainData(
      options,
      "Create the middleware with createH3Middleware in server/middleware instead.",
      "agentFriendly",
    );
    nuxt.options.runtimeConfig["agentFriendly"] = options;

    const { resolve } = createResolver(import.meta.url);
    addServerHandler({ middleware: true, handler: resolve("./runtime/middleware.js") });
  },
});

export default agentFriendlyModule;
