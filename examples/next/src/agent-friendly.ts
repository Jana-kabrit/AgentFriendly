import { AgentFriendlyMiddleware } from "@agent-friendly/next";

import { searchProducts } from "./products";

/** Used by the middleware for every request, and by route handlers that need the context. */
export const agentFriendly = new AgentFriendlyMiddleware({
  discovery: {
    llmsTxt: { title: "Example Shop", description: "A small shop built with Next.js." },
  },
  access: { deny: ["/admin/**"] },
  debug: process.env.NODE_ENV === "development",
});

agentFriendly.registerTool<{ query: string }>(
  {
    tool: "searchProducts",
    description: "Search the shop's products by name. Returns their names and prices in USD.",
    schema: {
      type: "object",
      properties: { query: { type: "string", description: "Part of the product name" } },
      required: ["query"],
    },
  },
  ({ query }) => searchProducts(query),
);
