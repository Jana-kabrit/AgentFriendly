import type { AgentFriendlyConfig } from "@agent-friendly/core";
import type { AstroIntegration } from "astro";

const CONFIG_MODULE_ID = "virtual:agent-friendly/config";

/**
 * @agent-friendly/astro — Astro Integration
 *
 * Registers the middleware without a `src/middleware.ts` file:
 *
 * ```typescript
 * // astro.config.mjs
 * import agentFriendly from "@agent-friendly/astro";
 *
 * export default defineConfig({
 *   output: "server",
 *   integrations: [agentFriendly({ access: { deny: ["/admin/**"] } })],
 * });
 * ```
 *
 * The configuration is written into the server bundle, so it has to be plain data and must
 * not contain secrets. For functions, regular expressions, secrets or tools, use
 * `createAgentFriendlyMiddleware` in `src/middleware.ts` instead.
 */
export function agentFriendlyIntegration(config: AgentFriendlyConfig = {}): AstroIntegration {
  assertPlainData(config);

  return {
    name: "@agent-friendly/astro",
    hooks: {
      "astro:config:setup": ({ addMiddleware, updateConfig }) => {
        addMiddleware({ entrypoint: "@agent-friendly/astro/entrypoint", order: "pre" });
        updateConfig({
          vite: {
            // The entrypoint imports the virtual module, so Vite has to process it.
            ssr: { noExternal: ["@agent-friendly/astro"] },
            plugins: [
              {
                name: "agent-friendly-config",
                resolveId: (id: string) => (id === CONFIG_MODULE_ID ? `\0${id}` : undefined),
                load: (id: string) =>
                  id === `\0${CONFIG_MODULE_ID}`
                    ? `export default ${JSON.stringify(config)};`
                    : undefined,
              },
            ],
          },
        });
      },
    },
  };
}

/** Functions and regular expressions would silently disappear when written as JSON. */
function assertPlainData(value: unknown, path = "config"): void {
  if (typeof value === "function" || value instanceof RegExp) {
    throw new Error(
      `[@agent-friendly/astro] ${path} cannot be used in astro.config. Use createAgentFriendlyMiddleware in src/middleware.ts instead.`,
    );
  }
  if (typeof value !== "object" || value === null) return;
  for (const [key, item] of Object.entries(value)) assertPlainData(item, `${path}.${key}`);
}
