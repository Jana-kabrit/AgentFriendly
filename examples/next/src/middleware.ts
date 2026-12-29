/**
 * This file has to be next to the `app` directory, or Next.js ignores it. In Next.js 16 it is
 * called `proxy.ts`.
 *
 * Start the example with `pnpm --filter agentfriendly-next-example dev`, then:
 *
 *   curl http://localhost:3000/ -H "Accept: text/markdown"
 *   curl http://localhost:3000/llms.txt
 *   curl http://localhost:3000/admin -A "GPTBot/1.3"
 *   curl http://localhost:3000/agent/tools/searchProducts -A "Claude-User/1.0" \
 *     -H "Content-Type: application/json" -d '{"query": "keyboard"}'
 */
import { createAgentFriendlyMiddleware } from "@agent-friendly/next";

import { agentFriendly } from "./agent-friendly";

export default createAgentFriendlyMiddleware(agentFriendly);

export const config = {
  // Every path except the static files of Next.js.
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
