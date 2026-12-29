/**
 * Express example. Start it with `pnpm --filter agentfriendly-express-example dev`, then:
 *
 *   curl http://localhost:3001/docs -H "Accept: text/markdown"
 *   curl http://localhost:3001/llms.txt
 *   curl http://localhost:3001/admin -A "GPTBot/1.3"
 *   curl http://localhost:3001/agent/tools/searchProducts -A "Claude-User/1.0" \
 *     -H "Content-Type: application/json" -d '{"query": "keyboard"}'
 *   curl http://localhost:3001/agent-debug
 */
import express from "express";

import {
  AgentFriendlyMiddleware,
  createAgentFriendlyMiddleware,
  getAgentContext,
} from "@agent-friendly/express";

const PRODUCTS = [
  { name: "Laptop Pro 14", price: 1299 },
  { name: "Mechanical Keyboard", price: 149 },
  { name: "Noise-Canceling Headphones", price: 299 },
];

const agentFriendly = new AgentFriendlyMiddleware({
  discovery: {
    llmsTxt: {
      title: "Example Shop",
      description: "A small shop that shows what AgentFriendly does.",
      manualEntries: [{ url: "/docs", title: "Documentation", description: "How the shop works" }],
    },
  },
  access: {
    deny: ["/admin/**"],
    rateLimit: { maxRequests: 60, windowSeconds: 60 },
  },
  privacy: { enabled: true },
  debug: process.env["NODE_ENV"] !== "production",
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
  ({ query }) => PRODUCTS.filter(({ name }) => name.toLowerCase().includes(query.toLowerCase())),
);

const app = express();
app.use(createAgentFriendlyMiddleware(agentFriendly));

app.get("/", (_request, response) => {
  const visitor = getAgentContext()?.isAgent ? "an AI agent" : "a person";
  response.send(`
    <html>
      <head><title>Example Shop</title></head>
      <body>
        <nav><a href="/docs">Documentation</a></nav>
        <main>
          <h1>Example Shop</h1>
          <p>You are ${visitor}. Agents get this page as markdown.</p>
          <p>Questions? Write to support@example.com, which agents see as a placeholder.</p>
        </main>
      </body>
    </html>`);
});

app.get("/docs", (_request, response) => {
  response.send(`
    <html>
      <head><title>Documentation</title></head>
      <body>
        <main>
          <h1>Documentation</h1>
          <p>See the <a href="/">home page</a>.</p>
          <pre><code class="language-bash">npm install @agent-friendly/express</code></pre>
        </main>
      </body>
    </html>`);
});

app.get("/admin", (_request, response) => {
  response.send("Only people get here.");
});

const port = Number(process.env["PORT"] ?? "3001");
app.listen(port, () => console.log(`The example shop runs at http://localhost:${port}`));
