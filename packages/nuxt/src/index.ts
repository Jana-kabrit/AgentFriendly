/**
 * Nuxt module for the AgentFriendly SDK, for `modules` in nuxt.config.ts.
 *
 * Server code imports from "@agent-friendly/nuxt/server" instead, so that the build tools
 * this file depends on do not end up in the server bundle.
 */
export { default } from "./module.js";
export type { ModuleOptions } from "./module.js";
