/** The part of Nitro's virtual module that the runtime middleware uses. */
declare module "#imports" {
  import type { AgentFriendlyConfig } from "@agent-friendly/core";
  export function useRuntimeConfig(): { readonly agentFriendly: AgentFriendlyConfig };
}
